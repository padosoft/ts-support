import {
	createFetch,
	type RetryOptions,
	retry,
	timeout,
} from "../../src/client/fetch/index";
import { retryAfterMs } from "../../src/client/fetch/retry-after";
import {
	type Case,
	equal,
	fake,
	json,
	nameOf,
	ok,
	type Respond,
	rejection,
	START,
	settle,
} from "./harness";

const URL_A = "http://api.test/a";

const setup = (respond: Respond, options: RetryOptions = {}) => {
	const parts = fake(respond);
	const send = createFetch({
		policies: [retry({ random: () => 0.5, ...options })],
		runtime: parts.runtime,
	});
	return { ...parts, send };
};

type Outcome = number | "camel" | "network" | "snake";

const OUTCOMES: readonly Outcome[] = [
	"network",
	408,
	429,
	502,
	503,
	504,
	"snake",
	"camel",
	400,
	401,
	404,
	409,
	500,
];

const answer = (outcome: Outcome): Response => {
	if (outcome === "network") {
		throw new TypeError("connection lost");
	}
	if (outcome === "snake") {
		return json(409, { code: "idempotency_in_progress" });
	}
	if (outcome === "camel") {
		return json(409, { code: "idempotencyInProgress" });
	}
	return json(outcome, { code: "other" });
};

const UNCERTAIN = "network 408 429 502 503 504";
/** method, headers, and the failures after which a second try is allowed. */
const RULES: readonly (readonly [string, readonly string[], string])[] = [
	["GET", [], UNCERTAIN],
	["HEAD", [], UNCERTAIN],
	["PUT", [], UNCERTAIN],
	["DELETE", [], UNCERTAIN],
	["POST", ["idempotency-key"], `${UNCERTAIN} snake camel`],
	["POST", [], ""],
	["PATCH", [], "429"],
	["PATCH", ["idempotency-key"], "429 snake camel"],
	["PUT", ["if-match"], "429"],
	["DELETE", ["if-match"], "429"],
	["GET", ["if-match"], "429"],
	["POST", ["if-match", "idempotency-key"], "429"],
	["OPTIONS", [], ""],
];

/** Checks of the retry behaviour. */
export const retryCases: readonly Case[] = [
	[
		"the retry table",
		async () => {
			for (const [method, names, allowed] of RULES) {
				for (const outcome of OUTCOMES) {
					const { calls, clock, send } = setup(() => answer(outcome), {
						attempts: 2,
					});
					const headers = Object.fromEntries(names.map((name) => [name, "v"]));
					const work = send(URL_A, { headers, method });
					// one row after the other
					await clock.run(work.catch(() => undefined));
					equal(
						calls.length,
						allowed.split(" ").includes(String(outcome)) ? 2 : 1,
						`${method} ${names.join()} ${outcome}:`,
					);
				}
			}
		},
	],
	[
		"a body is sent again, the same each time",
		async () => {
			for (const input of ["init", "request"]) {
				const { calls, clock, send } = setup((_, attempt) =>
					attempt < 3 ? json(503, {}) : ok(),
				);
				const init = {
					body: "payload",
					headers: { "idempotency-key": "k" },
					method: "POST",
				};
				const work =
					input === "init" ? send(URL_A, init) : send(new Request(URL_A, init));
				// one input form after the other
				equal((await clock.run(work)).status, 200);
				equal(
					calls.map(({ body }) => body),
					["payload", "payload", "payload"],
				);
				equal(calls[2]?.headers.get("idempotency-key"), "k");
			}
		},
	],
	[
		"a stream the caller gave is sent once",
		async () => {
			let pulls = 0;
			const { calls, send } = setup(() => json(503, {}));
			const body = new ReadableStream<Uint8Array>({
				pull: (controller) => {
					pulls += 1;
					controller.enqueue(new TextEncoder().encode("part"));
					controller.close();
				},
			});
			const init: RequestInit & { duplex: "half" } = {
				body,
				duplex: "half",
				method: "PUT",
			};
			const response = await send(URL_A, init);
			equal(
				[response.status, calls.length, calls[0]?.body, pulls],
				[503, 1, "part", 1],
			);
		},
	],
	[
		"Retry-After in seconds and as a date, when longer than the backoff",
		async () => {
			const values = [
				"2",
				new Date(START + 2000 + 5000).toUTCString(),
				"0",
				"soon",
			];
			const { clock, send } = setup(
				(_, attempt) => {
					const value = values[attempt - 1];
					return value === undefined
						? ok()
						: json(429, {}, { "retry-after": value });
				},
				{ attempts: 5, baseDelayMs: 100, maxDelayMs: 300 },
			);
			equal((await clock.run(send(URL_A))).status, 200);
			// Backoff with half jitter is 50, 100, 150, 150.
			equal(clock.waits, [2000, 5000, 150, 150]);
		},
	],
	[
		"the last answer or failure is the result",
		async () => {
			const busy = setup(() => json(503, { code: "busy" }));
			const response = await busy.clock.run(busy.send(URL_A));
			equal([busy.calls.length, await response.json()], [3, { code: "busy" }]);
			const down = setup(() => answer("network"), { attempts: 4 });
			const error = await down.clock.run(rejection(down.send(URL_A)));
			equal([down.calls.length, nameOf(error)], [4, "TypeError"]);
			const running = setup(() => answer("snake"));
			const last = await running.clock.run(
				running.send(URL_A, {
					headers: { "idempotency-key": "k" },
					method: "POST",
				}),
			);
			equal(await last.json(), { code: "idempotency_in_progress" });
		},
	],
	[
		"an abort ends a wait",
		async () => {
			const { calls, clock, send } = setup(() =>
				json(503, {}, { "retry-after": "60" }),
			);
			const caller = new AbortController();
			const work = rejection(send(URL_A, { signal: caller.signal }));
			await settle();
			equal([calls.length, clock.pending()], [1, 1]);
			caller.abort();
			equal(nameOf(await work), "AbortError");
			equal([calls.length, clock.pending()], [1, 0]);
		},
	],
	[
		"a wait that would pass the time limit is not started",
		async () => {
			for (const outcome of ["answer", "failure"]) {
				const { calls, clock, runtime } = fake(() => {
					if (outcome === "failure") {
						throw new TypeError("connection lost");
					}
					return json(503, {}, { "retry-after": "60" });
				});
				const send = createFetch({
					policies: [
						timeout({ ms: 1000 }),
						retry({ baseDelayMs: 4000, random: () => 0.5 }),
					],
					runtime,
				});
				const work = send(URL_A);
				const result =
					// one outcome after the other
					outcome === "answer"
						? String((await work).status)
						: nameOf(await rejection(work));
				equal(result, outcome === "answer" ? "503" : "TypeError");
				equal([calls.length, clock.pending(), clock.now() - START], [1, 0, 0]);
			}
		},
	],
	[
		"all three forms of an HTTP date are read as GMT",
		async () => {
			const then = Date.UTC(1994, 10, 6, 8, 49, 37);
			for (const value of [
				"Sun, 06 Nov 1994 08:49:37 GMT",
				"Sunday, 06-Nov-94 08:49:37 GMT",
				"Sun Nov  6 08:49:37 1994",
			]) {
				const response = new Response(null, {
					headers: { "retry-after": value },
				});
				equal(retryAfterMs(response, then - 1000), 1000, value);
			}
		},
	],
];

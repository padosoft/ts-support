import { z } from "zod";
import { auth, dedupe, retry, timeout } from "../../src/client/fetch/index";
import {
	ApiError,
	type ClientOptions,
	ConnectionError,
	ContractClient,
	type EndpointDescriptor,
} from "../../src/client/index";
import { createReactNativeRuntime } from "../../src/client/react-native";
import { createValidator } from "../../src/client/validation";
import { featureApi } from "../feature-fixture";
import {
	type Case,
	equal,
	fake,
	json,
	nameOf,
	ok,
	type Respond,
	rejection,
} from "../fetch/harness";
import { NotesClient } from "./generated";
import { BASE, serve } from "./serve";

const client = (respond: Respond, options: Partial<ClientOptions> = {}) => {
	const parts = fake(respond);
	const api = new ContractClient({
		baseUrl: BASE,
		runtime: parts.runtime,
		...options,
	});
	return { ...parts, api };
};

const read: EndpointDescriptor & { readonly id: "a" } = {
	body: "empty",
	id: "a",
	method: "GET",
	path: "/a",
	responses: { 200: "json" },
};
const post: EndpointDescriptor = { ...read, body: "json", method: "POST" };
const keyed: EndpointDescriptor = { ...post, idempotency: "optional" };

const busy = () => json(503, { code: "unavailable", status: 503 });

/** Checks of the client's options and errors. */
export const coreCases: readonly Case[] = [
	[
		"a client set up as before behaves as before",
		async () => {
			const { api, calls } = client(busy);
			await api.run(read, {});
			equal(calls.length, 3, "a GET is tried three times:");
			await api.run(post, { body: {} });
			equal(calls.length, 4, "a POST once:");
			equal(calls[3]?.headers.get("idempotency-key"), null);
			equal(calls[3]?.headers.get("authorization"), null);
		},
	],
	[
		"a retry policy replaces the built-in retries",
		async () => {
			const { api, calls, clock } = client(busy, { retry: retry() });
			await clock.run(api.run(read, {}));
			equal(calls.length, 3);
			const both = client(busy, { policies: [retry({ attempts: 2 })] });
			await both.clock.run(both.api.run(read, {}));
			equal(both.calls.length, 2);
		},
	],
	[
		"auth, dedupe and a time limit work through the options",
		async () => {
			let token = "old";
			const { api, calls } = client(
				({ headers }) =>
					headers.get("authorization") === "Bearer new" ? ok() : json(401, {}),
				{
					auth: auth({
						getToken: () => token,
						refresh: () => {
							token = "new";
						},
					}),
					dedupe: dedupe(),
				},
			);
			equal((await api.run(read, {})).ok, true);
			equal(calls.length, 2, "a refused token is renewed once:");
			const [one, two] = await Promise.all([
				api.run(read, {}),
				api.run(read, {}),
			]);
			equal([one.ok, two.ok, calls.length], [true, true, 3]);
			const slow = client(() => new Promise<Response>(() => undefined), {
				timeout: timeout({ ms: 60_000 }),
			});
			const work = slow.api.run(read, {});
			const result = await slow.clock.run(work);
			equal(
				!result.ok &&
					result.error instanceof ConnectionError &&
					result.error.reason,
				"timeout",
			);
			equal(slow.calls.length, 1);
		},
	],
	[
		"a key is made once for a call and kept for its retries",
		async () => {
			const { api, calls, clock } = client(
				(_, attempt) => (attempt % 2 ? busy() : ok()),
				{ retry: retry() },
			);
			await clock.run(api.run(keyed, { body: {} }));
			await clock.run(api.run(keyed, { body: {} }));
			await clock.run(
				api.run(keyed, { body: {} }, { idempotencyKey: 'mine"\\' }),
			);
			await clock.run(
				api.run(
					keyed,
					{ body: {} },
					{ headers: { "idempotency-key": '"header"' } },
				),
			);
			await clock.run(api.run(post, { body: {} }, { idempotencyKey: "asked" }));
			equal(
				calls.map(({ headers }) => headers.get("idempotency-key")),
				[
					'"id-1"',
					'"id-1"',
					'"id-2"',
					'"id-2"',
					'"mine\\"\\\\"',
					'"mine\\"\\\\"',
					'"header"',
					'"header"',
					'"asked"',
					'"asked"',
				],
			);
		},
	],
	[
		"the server takes the key and If-Match the client sends",
		async () => {
			const { fetch, context } = serve();
			const api = new NotesClient({ baseUrl: BASE, fetch });
			const created = await api.notes.create({ body: { text: "hi" } });
			equal("text" in created && created.text, "hi");
			const key = { idempotencyKey: "again" };
			await api.notes.create({ body: { text: "x" } }, key);
			await api.notes.create({ body: { text: "x" } }, key);
			equal(context.runs.length, 2, "the repeated call ran once:");
			const input = { body: { text: "new" }, params: { note_id: "n" } };
			equal(
				(await api.notes.update(input, { ifMatch: '"1"' }).safe()).ok,
				true,
			);
			const stale = await api.notes.update(input, { ifMatch: '"0"' }).safe();
			equal(
				!stale.ok &&
					stale.error instanceof ApiError &&
					stale.error.problem.code,
				"precondition_failed",
			);
			const header = await api.notes
				.update(input, { headers: { "if-match": '"1"' } })
				.safe();
			equal(header.ok, true);
		},
	],
	[
		"errors carry retryAfter, and unknown codes arrive",
		async () => {
			const later = new Date(Date.now() + 90_000).toUTCString();
			for (const [value, expected] of [
				["5", 5000],
				[later, later],
				["soon", undefined],
			]) {
				const { api } = client(() =>
					json(
						422,
						{ code: "added_tomorrow", status: 422 },
						{ "retry-after": String(value) },
					),
				);
				const before = Date.now();
				// one value after the other
				const result = await api.run(read, {});
				if (result.ok || !(result.error instanceof ApiError)) {
					throw new Error("Expected an ApiError.");
				}
				equal(result.error.problem.code, "added_tomorrow");
				const at = result.error.retryAfter;
				if (typeof expected === "number") {
					const wait = (at?.getTime() ?? 0) - before;
					equal(wait >= expected && wait < expected + 1000, true);
				} else {
					equal(at?.toUTCString(), expected);
				}
			}
		},
	],
	[
		"a client runs on what React Native has",
		async () => {
			const { timeout: builtIn, any } = AbortSignal;
			try {
				Object.assign(AbortSignal, { any: undefined, timeout: undefined });
				const parts = fake(ok);
				const runtime = createReactNativeRuntime({
					fetch: parts.runtime.fetch,
					randomId: () => "native",
				});
				const api = new ContractClient({
					baseUrl: BASE,
					runtime,
					timeout: timeout({ ms: 30_000 }),
				});
				const caller = new AbortController();
				const result = await api.run(
					keyed,
					{ body: {} },
					{ signal: caller.signal },
				);
				equal(result.ok, true);
				equal(parts.calls[0]?.headers.get("idempotency-key"), '"native"');
			} finally {
				Object.assign(AbortSignal, { any, timeout: builtIn });
			}
		},
	],
	[
		"validation covers events only when it is on",
		async () => {
			const validator = createValidator(featureApi, "response");
			const bad = await rejection(
				validator.event?.("notes.watch", "changed", { revision: "no" }) ??
					Promise.resolve(),
			);
			equal(nameOf(bad), "Error");
			equal(
				z
					.object({})
					.safeParse(await validator.event?.("notes.watch", "other", {}))
					.success,
				true,
			);
		},
	],
	[
		"built-in retries wait as Retry-After asks and drop the refused body",
		async () => {
			const real = globalThis.setTimeout;
			const waits: unknown[] = [];
			// The built-in retries use the global timer, so it is made instant.
			Object.assign(globalThis, {
				setTimeout: (run: () => void, ms: number) => {
					waits.push(ms);
					return real(run, 0);
				},
			});
			try {
				let cancelled = 0;
				const refuse = (after: string) =>
					new Response(
						new ReadableStream<Uint8Array>({
							cancel: () => {
								cancelled += 1;
							},
						}),
						{ headers: { "retry-after": after }, status: 503 },
					);
				const asking = client((_, attempt) =>
					attempt === 1 ? refuse("5") : ok(),
				);
				equal((await asking.api.run(read, {})).ok, true);
				equal([asking.calls.length, waits, cancelled], [2, [5000], 1]);
				const shorter = client((_, attempt) =>
					attempt < 3 ? refuse("0") : ok(),
				);
				waits.length = 0;
				await shorter.api.run(read, {});
				equal(waits, [200, 400], "never sooner than before:");
				const long = client(() =>
					json(
						503,
						{ code: "unavailable", status: 503 },
						{ "retry-after": "30" },
					),
				);
				waits.length = 0;
				const result = await long.api.run(read, {});
				equal([long.calls.length, waits], [1, []]);
				equal(
					!result.ok && result.error instanceof ApiError && result.error.status,
					503,
				);
			} finally {
				Object.assign(globalThis, { setTimeout: real });
			}
		},
	],
	[
		"the descriptor can name the media type of a JSON body",
		async () => {
			const { api, calls } = client(ok);
			const patch: EndpointDescriptor = { ...post, method: "PATCH" };
			await api.run(patch, { body: {} });
			await api.run(
				{ ...patch, contentTypes: ["application/merge-patch+json"] },
				{ body: {} },
			);
			equal(
				calls.map(({ headers }) => headers.get("content-type")),
				["application/json", "application/merge-patch+json"],
			);
		},
	],
	[
		"a header of one call replaces a default, whatever its case",
		async () => {
			const { api, calls } = client(ok, {
				headers: { Authorization: "Bearer default", "If-Match": '"0"' },
			});
			await api.run(keyed, { body: {}, headers: { "IF-MATCH": '"input"' } });
			await api.run(
				keyed,
				{ body: {} },
				{
					headers: {
						authorization: "Bearer call",
						"Idempotency-Key": '"header"',
						"if-match": '"call"',
					},
				},
			);
			equal(
				calls.map(({ headers }) =>
					["authorization", "if-match", "idempotency-key"].map((name) =>
						headers.get(name),
					),
				),
				[
					["Bearer default", '"input"', '"id-1"'],
					["Bearer call", '"call"', '"header"'],
				],
			);
		},
	],
	[
		"what a request already says is not given to `fetch` again",
		async () => {
			const policies: unknown[] = [];
			const parts = fake(ok);
			const api = new ContractClient({
				baseUrl: BASE,
				runtime: {
					...parts.runtime,
					// A second argument would undo the `referrerPolicy` of the request.
					fetch: async (input, init) => {
						policies.push((input as Request).redirect, init);
						return ok();
					},
				},
			});
			api.use({
				name: "quiet",
				onRequest: ({ request }) =>
					new Request(request, { referrerPolicy: "no-referrer" }),
			});
			await api.run(read, {});
			equal(policies, ["manual", undefined]);
		},
	],
];

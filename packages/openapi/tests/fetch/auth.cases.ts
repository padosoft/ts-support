import {
	auth,
	createFetch,
	dedupe,
	retry,
	timeout,
} from "../../src/client/fetch/index";
import {
	type Case,
	equal,
	fake,
	gate,
	json,
	nameOf,
	ok,
	rejection,
	type Sent,
	settle,
} from "./harness";

const URL_A = "http://api.test/a";

/** Tokens `old` and then `new`, and a count of refreshes. */
const session = (refreshing?: () => Promise<unknown>) => {
	const state = { refreshes: 0, token: "old" };
	const policy = auth({
		getToken: () => state.token,
		refresh: async () => {
			state.refreshes += 1;
			await refreshing?.();
			state.token = "new";
		},
	});
	return { policy, state };
};

const expired = ({ headers }: Sent): Response =>
	headers.get("authorization") === "Bearer new" ? ok() : json(401, {});

/** Checks of the auth behaviour. */
export const authCases: readonly Case[] = [
	[
		"the token is read for every request, and an explicit header is kept",
		async () => {
			const tokens = ["one", "two", undefined];
			const { calls, runtime } = fake(ok);
			const send = createFetch({
				policies: [
					auth({ getToken: () => tokens.shift(), refresh: () => undefined }),
				],
				runtime,
			});
			await send(URL_A);
			await send(URL_A);
			await send(URL_A);
			await send(URL_A, { headers: { authorization: "Basic x" } });
			equal(
				calls.map(({ headers }) => headers.get("authorization")),
				["Bearer one", "Bearer two", null, "Basic x"],
			);
		},
	],
	[
		"fifty calls with an expired token cause one refresh",
		async () => {
			const slow = gate();
			const { policy, state } = session(() => slow.promise);
			const { calls, runtime } = fake(expired);
			const send = createFetch({ policies: [policy], runtime });
			const work = Array.from({ length: 50 }, (_, index) =>
				send(new Request(URL_A, { body: `n${index}`, method: "POST" })),
			);
			await settle();
			equal([state.refreshes, calls.length], [1, 50]);
			slow.open();
			const statuses = (await Promise.all(work)).map(({ status }) => status);
			equal(
				[statuses.every((status) => status === 200), state.refreshes],
				[true, 1],
			);
			equal(calls.length, 100);
			equal(new Set(calls.slice(50).map(({ body }) => body)).size, 50);
		},
	],
	[
		"a failed refresh releases every waiting call with its 401",
		async () => {
			const slow = gate();
			const { policy, state } = session(async () => {
				await slow.promise;
				throw new Error("signed out");
			});
			const { calls, runtime } = fake(expired);
			const send = createFetch({ policies: [policy], runtime });
			const work = Array.from({ length: 50 }, () => send(URL_A));
			await settle();
			slow.open();
			const statuses = (await Promise.all(work)).map(({ status }) => status);
			equal(
				[statuses.every((status) => status === 401), state.refreshes],
				[true, 1],
			);
			equal(calls.length, 50);
			equal((await send(URL_A)).status, 401);
			equal(state.refreshes, 2, "a later call may try again");
		},
	],
	[
		"a late 401 for the old token starts no second refresh",
		async () => {
			for (const fails of [false, true]) {
				const late = gate();
				const { policy, state } = session(async () => {
					if (fails) {
						throw new Error("signed out");
					}
				});
				const { calls, runtime } = fake(async (sent, attempt) => {
					if (attempt === 1) {
						await late.promise;
					}
					return expired(sent);
				});
				const send = createFetch({ policies: [policy], runtime });
				const first = send(URL_A);
				await settle();
				const second = await send(URL_A);
				late.open();
				// one outcome after the other
				const status = (await first).status;
				equal([status, second.status], fails ? [401, 401] : [200, 200]);
				equal([state.refreshes, calls.length], [1, fails ? 2 : 4]);
			}
		},
	],
	[
		"a second 401 goes to the caller",
		async () => {
			const { policy, state } = session();
			const { calls, runtime } = fake(() => json(401, { code: "no" }));
			const send = createFetch({ policies: [policy], runtime });
			const response = await send(URL_A);
			equal([response.status, calls.length, state.refreshes], [401, 2, 1]);
			equal(await response.json(), { code: "no" });
		},
	],
	[
		"step_up_required is never sent again",
		async () => {
			const rows: readonly (readonly [number, string])[] = [
				[401, "step_up_required"],
				[403, "stepUpRequired"],
			];
			for (const [status, code] of rows) {
				const seen: unknown[] = [];
				const { calls, runtime } = fake(() => json(status, { code }));
				const send = createFetch({
					policies: [
						auth({
							getToken: () => "t",
							onStepUp: async (response) => {
								seen.push(await response.json());
							},
							refresh: () => seen.push("refresh"),
						}),
						retry(),
					],
					runtime,
				});
				// one status after the other
				const response = await send(URL_A);
				equal(await response.json(), { code });
				await settle();
				equal([calls.length, seen], [1, [{ code }]]);
			}
		},
	],
	[
		"a stream body is not replayed, but the token is renewed",
		async () => {
			const { policy, state } = session();
			const { calls, runtime } = fake(expired);
			const send = createFetch({ policies: [policy], runtime });
			const body = new Blob(["x"]).stream();
			const init: RequestInit & { duplex: "half" } = {
				body,
				duplex: "half",
				method: "POST",
			};
			const response = await send(URL_A, init);
			equal([response.status, calls.length, state.refreshes], [401, 1, 1]);
		},
	],
	[
		"a caller can give up while waiting for the refresh",
		async () => {
			const slow = gate();
			const { policy } = session(() => slow.promise);
			const { runtime } = fake(expired);
			const send = createFetch({ policies: [policy], runtime });
			const caller = new AbortController();
			const quitter = rejection(send(URL_A, { signal: caller.signal }));
			const stayer = send(URL_A);
			await settle();
			caller.abort();
			equal(nameOf(await quitter), "AbortError");
			slow.open();
			equal((await stayer).status, 200);
		},
	],
	[
		"the default order: one refresh and one request for identical calls",
		async () => {
			const { policy, state } = session();
			const { calls, clock, runtime } = fake(async (sent, attempt) => {
				if (attempt === 1) {
					return json(503, {});
				}
				// Long enough for every replay to join the same request.
				await settle();
				return expired(sent);
			});
			const send = createFetch({
				policies: [timeout({ ms: 30_000 }), policy, dedupe(), retry()],
				runtime,
			});
			const work = Promise.all(Array.from({ length: 50 }, () => send(URL_A)));
			// Past the wait before the retry, well before the time limit.
			await clock.advance(1000);
			const responses = await work;
			const bodies = await Promise.all(
				responses.map((response) => response.json()),
			);
			equal([bodies.length, state.refreshes, calls.length], [50, 1, 3]);
			equal(clock.pending(), 0);
		},
	],
];

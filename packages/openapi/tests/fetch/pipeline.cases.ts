import {
	createFetch,
	defaultRuntime,
	type FetchPolicy,
	TimeoutError,
	timeout,
} from "../../src/client/fetch/index";
import {
	type Case,
	equal,
	fake,
	gate,
	listenerCount,
	nameOf,
	ok,
	rejection,
	settle,
} from "./harness";

const URL_A = "http://api.test/a";

/** Puts the counter on the signal the next policies see. */
const watched = (counter: ReturnType<typeof listenerCount>): FetchPolicy => ({
	name: "watch",
	wrap: (next) => (request) => {
		counter.watch(request.signal);
		return next(request);
	},
});

const timeoutChecks = async (): Promise<void> => {
	const never = gate<Response>();
	const late = fake(() => never.promise);
	const counter = listenerCount();
	const send = createFetch({
		policies: [watched(counter), timeout({ ms: 1000 })],
		runtime: late.runtime,
	});
	const work = rejection(send(URL_A));
	await late.clock.advance(999);
	equal(late.calls[0]?.signal.aborted, false);
	await late.clock.advance(1);
	const error = await work;
	equal([error instanceof TimeoutError, nameOf(error)], [true, "TimeoutError"]);
	equal(late.calls[0]?.signal.aborted, true);
	equal([late.clock.pending(), counter.count()], [0, 0], "after a timeout");

	const caller = new AbortController();
	const aborted = rejection(send(URL_A, { signal: caller.signal }));
	await settle();
	caller.abort();
	equal(nameOf(await aborted), "AbortError");
	equal([late.clock.pending(), counter.count()], [0, 0], "after an abort");

	equal(
		nameOf(await rejection(send(URL_A, { signal: caller.signal }))),
		"AbortError",
	);
	equal(late.calls.length, 2, "an aborted signal sends nothing");
};

/** Checks of the pipeline behaviour. */
export const pipelineCases: readonly Case[] = [
	[
		"the first policy is the outermost, and every input form works",
		async () => {
			const order: string[] = [];
			const mark = (name: string): FetchPolicy => ({
				name,
				wrap: (next) => async (request) => {
					order.push(`>${name}`);
					const response = await next(request);
					order.push(`<${name}`);
					return response;
				},
			});
			const { calls, runtime } = fake(ok);
			const send = createFetch({ policies: [mark("a"), mark("b")], runtime });
			await send(URL_A);
			equal(order, [">a", ">b", "<b", "<a"]);
			await send(new URL(URL_A), { body: "one", method: "POST" });
			// The shape `openapi-fetch` uses.
			const single: (request: Request) => Promise<Response> = send;
			await single(new Request(URL_A, { body: "two", method: "PUT" }));
			await send(new Request(URL_A), { method: "DELETE" });
			equal(
				calls.map(({ body, method }) => `${method} ${body}`),
				["GET ", "POST one", "PUT two", "DELETE "],
			);
		},
	],
	[
		"the default runtime looks the globals up when used",
		async () => {
			const send = createFetch();
			const real = globalThis.fetch;
			const seen: unknown[] = [];
			try {
				Object.assign(globalThis, {
					fetch: async (request: Request) => {
						seen.push(request.url);
						return ok();
					},
				});
				await send(URL_A);
			} finally {
				Object.assign(globalThis, { fetch: real });
			}
			equal(seen, [URL_A]);
			const ids = [defaultRuntime.randomId(), defaultRuntime.randomId()];
			equal(new Set(ids).size, 2);
			const stop = new AbortController();
			const long = rejection(defaultRuntime.sleep(9e9, stop.signal));
			stop.abort();
			equal(nameOf(await long), "AbortError");
			await defaultRuntime.sleep(0);
		},
	],
	["timeout and abort stay distinct and leave nothing behind", timeoutChecks],
	[
		"the same without AbortSignal.any",
		async () => {
			const { any } = AbortSignal;
			try {
				Object.assign(AbortSignal, { any: undefined });
				await timeoutChecks();
			} finally {
				Object.assign(AbortSignal, { any });
			}
		},
	],
	[
		"after the headers no timer is left and the caller can still abort",
		async () => {
			const { calls, clock, runtime } = fake(ok);
			const send = createFetch({ policies: [timeout({ ms: 1000 })], runtime });
			const caller = new AbortController();
			const response = await send(URL_A, { signal: caller.signal });
			equal(clock.pending(), 0);
			await clock.advance(5000);
			equal(calls[0]?.signal.aborted, false);
			caller.abort();
			equal(calls[0]?.signal.aborted, true);
			equal(response.status, 200);
		},
	],
	[
		"a step that ignores the signal cannot outlast the time limit",
		async () => {
			const answer = gate<Response>();
			let cancelled = false;
			const deaf: FetchPolicy = {
				name: "deaf",
				wrap: () => () => answer.promise,
			};
			const { clock, runtime } = fake(ok);
			const send = createFetch({
				policies: [timeout({ ms: 10 }), deaf],
				runtime,
			});
			const work = rejection(send(URL_A));
			await clock.advance(10);
			equal(nameOf(await work), "TimeoutError");
			answer.open(
				new Response(
					new ReadableStream({
						cancel: () => {
							cancelled = true;
						},
					}),
				),
			);
			await settle();
			equal(cancelled, true, "the late answer is freed");
		},
	],
];

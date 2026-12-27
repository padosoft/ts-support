import {
	createEventStreamParser,
	createFetch,
	dedupe,
	EventStreamError,
	type EventStreamOptions,
	type FetchPolicy,
	readEventStream,
	timeout,
} from "../../src/client/fetch/index";
import {
	type Case,
	drain,
	equal,
	fake,
	json,
	listenerCount,
	nameOf,
	ok,
	type Respond,
	rejection,
	settle,
} from "./harness";

const URL_A = "http://api.test/a";
const encoder = new TextEncoder();

/** What a promise has done once everything that can run has run. */
const outcome = async (work: Promise<unknown>): Promise<string> => {
	let state = "pending";
	work.then(
		(value) => {
			state = `value ${String(value)}`;
		},
		(error: unknown) => {
			state = nameOf(error);
		},
	);
	await settle();
	return state;
};

/** A body that the test feeds by hand. */
const manual = () => {
	const seen = { cancelled: false };
	let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
	const response = new Response(
		new ReadableStream<Uint8Array>({
			cancel: () => {
				seen.cancelled = true;
			},
			start: (own) => {
				controller = own;
			},
		}),
		{ headers: { "content-type": "text/event-stream" } },
	);
	return {
		close: () => controller?.close(),
		push: (text: string) => controller?.enqueue(encoder.encode(text)),
		response,
		seen,
	};
};

/** Puts the counter on the signal the next policies see. */
const watched = (counter: ReturnType<typeof listenerCount>): FetchPolicy => ({
	name: "watch",
	wrap: (next) => (request) => {
		counter.watch(request.signal);
		return next(request);
	},
});

const deduped = (respond: Respond, extra: readonly FetchPolicy[] = []) => {
	const parts = fake(respond);
	const send = createFetch({
		policies: [...extra, dedupe()],
		runtime: parts.runtime,
	});
	return { ...parts, send };
};

const events = (respond: Respond, options: EventStreamOptions = {}) => {
	const parts = fake(respond);
	const stream = readEventStream(URL_A, {
		random: () => 0.5,
		runtime: parts.runtime,
		...options,
	});
	const next = async (): Promise<string> => {
		const { done, value } = await parts.clock.run(stream.next());
		if (done) {
			return "done";
		}
		return value.type === "reset" ? "reset" : value.data;
	};
	return { ...parts, next, stream };
};

const stream = (text: string): Response =>
	new Response(text, { headers: { "content-type": "text/event-stream" } });

const expiredPosition = (code = "position_expired"): Response =>
	json(410, { code });

/** Checks of what the review found. */
export const findingCases: readonly Case[] = [
	[
		"reset comes once the new stream has answered, before its events",
		async () => {
			const answers = [
				() => stream("id: 1\ndata: a\n\n"),
				() => expiredPosition(),
				() => json(503, {}),
				() => stream("id: 9\ndata: b\n\n"),
			];
			const { calls, next } = events(
				(_, attempt) =>
					answers[attempt - 1]?.() ?? new Response(null, { status: 204 }),
			);
			equal(await next(), "a");
			equal(await next(), "reset");
			equal(calls.length, 4, "connected before the app reloads:");
			equal([await next(), await next()], ["b", "done"]);
		},
	],
	[
		"a reset that is still pending is not lost when the stream ends",
		async () => {
			const { next } = events((_, attempt) => {
				if (attempt === 1) {
					return stream("id: 1\ndata: a\n\n");
				}
				return attempt === 2
					? expiredPosition()
					: new Response(null, { status: 204 });
			});
			equal([await next(), await next(), await next()], ["a", "reset", "done"]);
		},
	],
	[
		"by default only 410 with position_expired means the position is too old",
		async () => {
			for (const code of ["position_expired", "positionExpired"]) {
				const parts = events(
					(_, attempt) =>
						attempt === 1 ? expiredPosition(code) : stream("data: a\n\n"),
					{ lastEventId: "1" },
				);
				// one spelling after the other
				equal(await parts.next(), "reset", `${code}:`);
			}
			for (const answer of [
				expiredPosition("gone"),
				json(404, { code: "position_expired" }),
			]) {
				const parts = events(() => answer, { lastEventId: "1" });
				// one answer after the other
				const error = await rejection(parts.stream.next());
				equal(error instanceof EventStreamError, true);
			}
		},
	],
	[
		"a line or an event that grows without end is refused",
		async () => {
			for (const text of [
				`data: ${"x".repeat(200)}`,
				"data: 0123456789\n".repeat(20),
				"data\n".repeat(200),
				`:${"x".repeat(200)}\n`,
			]) {
				const parser = createEventStreamParser({ maxEventSize: 100 });
				let name = "accepted";
				try {
					for (let start = 0; start < text.length; start += 7) {
						parser.push(encoder.encode(text.slice(start, start + 7)));
					}
				} catch (error) {
					name = nameOf(error);
				}
				equal(name, "EventTooLargeError", text.slice(0, 12));
			}
			const fine = createEventStreamParser({ maxEventSize: 100 });
			const many = "data: 0123456789\n\n".repeat(50);
			equal(fine.push(encoder.encode(many)).length, 50);
			const body = manual();
			const { clock, stream: items } = events(() => body.response, {
				maxEventSize: 100,
			});
			const first = rejection(items.next());
			await settle();
			body.push("data: ".padEnd(300, "x"));
			equal(nameOf(await first), "EventTooLargeError");
			await settle();
			equal([body.seen.cancelled, clock.pending()], [true, 0]);
		},
	],
	[
		"dedupe: a lone caller can still stop the body",
		async () => {
			const body = manual();
			const { calls, send } = deduped(() => body.response);
			const caller = new AbortController();
			const response = await send(URL_A, { signal: caller.signal });
			const text = drain(response);
			equal(await outcome(text), "pending");
			caller.abort();
			equal(await outcome(text), "AbortError");
			equal([body.seen.cancelled, calls[0]?.signal.aborted], [true, true]);
		},
	],
	[
		"dedupe: each caller ends only its own body, the last one ends the request",
		async () => {
			const body = manual();
			const { calls, send } = deduped(() => body.response);
			const callers = [new AbortController(), new AbortController()];
			const work = callers.map(({ signal }) => send(URL_A, { signal }));
			const [first, second] = await Promise.all(work);
			const one = drain(first);
			const two = drain(second);
			equal([await outcome(one), await outcome(two)], ["pending", "pending"]);
			callers[0]?.abort();
			equal(
				[await outcome(one), await outcome(two)],
				["AbortError", "pending"],
			);
			equal([body.seen.cancelled, calls[0]?.signal.aborted], [false, false]);
			body.push("more");
			await settle();
			callers[1]?.abort();
			equal(await outcome(two), "AbortError");
			equal(calls[0]?.signal.aborted, true);
		},
	],
	[
		"dedupe: no listener stays once a body has ended or been cancelled",
		async () => {
			const counter = listenerCount();
			const { send } = deduped(() => {
				const response = ok();
				Object.defineProperty(response, "url", { value: URL_A });
				return response;
			}, [watched(counter)]);
			const [first, second] = await Promise.all([send(URL_A), send(URL_A)]);
			// Alone, so it gets the answer that `fetch` gave.
			const third = await send(URL_A);
			equal([third.url, third.clone().url, third.status], [URL_A, URL_A, 200]);
			equal(await third.json(), { ok: true });
			await second.body?.cancel();
			equal(await first.text(), '{"ok":true}');
			await settle();
			// The unread clone above keeps nothing: its source has ended.
			equal(counter.count(), 0);
		},
	],
	[
		"dedupe: requests with other options are not shared",
		async () => {
			// Two values that `Request` itself accepts, for each option.
			const options: readonly (readonly [string, string, string])[] = [
				["cache", "no-store", "reload"],
				["credentials", "omit", "include"],
				["integrity", "sha256-a", "sha256-b"],
				["mode", "cors", "same-origin"],
				["redirect", "follow", "error"],
			];
			let value: [string, string | undefined] | undefined;
			const set: FetchPolicy = {
				name: "set",
				wrap: (next) => (request) => {
					if (value) {
						const [name, own] = value;
						let reads = 0;
						Object.defineProperty(request, name, {
							get: () => {
								reads += 1;
								// Like a runtime that does not implement the option.
								if (own === undefined && reads === 1) {
									throw new Error("Not implemented.");
								}
								return own;
							},
						});
					}
					return next(request);
				},
			};
			for (const [name, first, second] of options) {
				const { calls, send } = deduped(ok, [set]);
				const work = [first, second, undefined, undefined].map((own) => {
					value = [name, own];
					return send(URL_A);
				});
				// one option after the other
				await Promise.all(work);
				equal(calls.length, 3, `${name}:`);
			}
		},
	],
	[
		"without AbortSignal.any no listener stays after the body",
		async () => {
			const { any } = AbortSignal;
			try {
				Object.assign(AbortSignal, { any: undefined });
				const counter = listenerCount();
				const { runtime } = fake(ok);
				const send = createFetch({
					policies: [watched(counter), timeout({ ms: 1000 })],
					runtime,
				});
				await (await send(URL_A)).text();
				await (await send(URL_A)).body?.cancel();
				await settle();
				equal(counter.count(), 0);
				const caller = new AbortController();
				const body = manual();
				const slow = fake(() => body.response);
				const response = await createFetch({
					policies: [timeout({ ms: 1000 })],
					runtime: slow.runtime,
				})(URL_A, { signal: caller.signal });
				caller.abort();
				equal(slow.calls[0]?.signal.aborted, true, "the body can be stopped");
				equal(response.status, 200);
			} finally {
				Object.assign(AbortSignal, { any });
			}
		},
	],
];

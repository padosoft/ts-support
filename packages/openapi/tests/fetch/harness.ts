// Runs unchanged in Bun, Node and workerd, so it needs no test framework.
import type { ClientRuntime, Fetch } from "../../src/client/fetch/index";

/** One check: a name and code that throws when it fails. */
export type Case = readonly [
	name: string,
	run: (baseUrl: string) => Promise<void>,
];

/** Compares as JSON. */
export const equal = (actual: unknown, expected: unknown, note = ""): void => {
	const [found, wanted] = [JSON.stringify(actual), JSON.stringify(expected)];
	if (found !== wanted) {
		throw new Error(`${note} expected ${wanted}, found ${found}`);
	}
};

/** The reason a promise rejected with. */
export const rejection = async (work: Promise<unknown>): Promise<unknown> => {
	try {
		await work;
	} catch (error) {
		return error;
	}
	throw new Error("Expected a rejection.");
};

/** The name of an error. */
export const nameOf = (error: unknown): string =>
	error instanceof Error ? error.name : String(error);

/**
 * Reads a body to its end. Unlike `text()`, the reader of a browser keeps the
 * reason why a wrapped body failed.
 */
export const drain = async (
	body: Response | ReadableStreamDefaultReader<Uint8Array> | undefined,
): Promise<void> => {
	const reader = body instanceof Response ? body.body?.getReader() : body;
	while (reader && !(await reader.read()).done) {
		// parts arrive in order
	}
};

/** Lets pending promises and streams run. No time is waited for. */
export const settle = async (): Promise<void> => {
	for (let turn = 0; turn < 4; turn += 1) {
		// one turn after the other
		await new Promise((resolve) => setTimeout(resolve, 0));
	}
};

/** Where the fake clock starts. */
export const START = Date.parse("2026-01-01T00:00:00Z");

interface Timer {
	readonly at: number;
	readonly fire: () => void;
}

/** A clock that moves only when told to. */
export const fakeClock = () => {
	let now = START;
	const timers = new Set<Timer>();
	const waits: number[] = [];
	const sleep = (ms: number, signal?: AbortSignal): Promise<void> =>
		new Promise<void>((resolve, reject) => {
			waits.push(ms);
			if (signal?.aborted) {
				reject(signal.reason);
				return;
			}
			const stop = (): void => {
				timers.delete(timer);
				reject(signal?.reason);
			};
			const timer: Timer = {
				at: now + ms,
				fire: () => {
					signal?.removeEventListener("abort", stop);
					resolve();
				},
			};
			timers.add(timer);
			signal?.addEventListener("abort", stop, { once: true });
		});
	const fireNext = (until: number): boolean => {
		const [next] = [...timers].sort((a, b) => a.at - b.at);
		if (!next || next.at > until) {
			return false;
		}
		timers.delete(next);
		now = next.at;
		next.fire();
		return true;
	};
	const advance = async (ms: number): Promise<void> => {
		const until = now + ms;
		await settle();
		while (fireNext(until)) {
			// timers fire one after the other
			await settle();
		}
		now = until;
	};
	/** Fires timers in order until the work is done. */
	const run = async <Value>(work: Promise<Value>): Promise<Value> => {
		let done = false;
		const finished = work.finally(() => {
			done = true;
		});
		finished.catch(() => undefined);
		for (let turn = 0; !done; turn += 1) {
			if (turn > 5000) {
				throw new Error("The work never ended.");
			}
			// one step at a time
			await settle();
			if (!done) {
				fireNext(Number.POSITIVE_INFINITY);
			}
		}
		return await finished;
	};
	return {
		advance,
		now: (): number => now,
		pending: (): number => timers.size,
		run,
		sleep,
		waits,
	};
};

/** The fake clock. */
export type Clock = ReturnType<typeof fakeClock>;

/** What the fake server received. */
export interface Sent {
	readonly body: string;
	readonly headers: Headers;
	readonly method: string;
	readonly signal: AbortSignal;
	readonly url: string;
}

/** Answers one request of the fake server. */
export type Respond = (
	sent: Sent,
	attempt: number,
) => Promise<Response> | Response;

/** A `fetch` that reads the body and obeys the signal, as a real one does. */
export const fakeFetch = (respond: Respond) => {
	const calls: Sent[] = [];
	const send: Fetch = async (input, init) => {
		const request =
			input instanceof Request ? input : new Request(String(input), init);
		const { signal } = request;
		if (signal.aborted) {
			throw signal.reason;
		}
		const sent: Sent = {
			body: request.body ? await request.text() : "",
			headers: request.headers,
			method: request.method,
			signal,
			url: request.url,
		};
		calls.push(sent);
		return await new Promise<Response>((resolve, reject) => {
			const stop = (): void => reject(signal.reason);
			signal.addEventListener("abort", stop, { once: true });
			Promise.resolve(respond(sent, calls.length))
				.finally(() => signal.removeEventListener("abort", stop))
				.then(resolve, reject);
		});
	};
	return { calls, fetch: send };
};

/** A runtime with a fake clock and a fake server. */
export const fake = (respond: Respond) => {
	const clock = fakeClock();
	const server = fakeFetch(respond);
	let ids = 0;
	const runtime: ClientRuntime = {
		fetch: server.fetch,
		now: clock.now,
		randomId: () => {
			ids += 1;
			return `id-${ids}`;
		},
		sleep: clock.sleep,
	};
	return { calls: server.calls, clock, runtime };
};

/** An answer held back until the test releases it. */
export const gate = <Value = void>() => {
	let open: (value: Value) => void = () => undefined;
	const promise = new Promise<Value>((resolve) => {
		open = resolve;
	});
	return { open: (value: Value): void => open(value), promise };
};

/** A JSON answer. */
export const json = (
	status: number,
	body: unknown,
	headers: Record<string, string> = {},
): Response =>
	new Response(JSON.stringify(body), {
		headers: { "content-type": "application/json", ...headers },
		status,
	});

/** A successful answer. */
export const ok = (): Response => json(200, { ok: true });

/** Counts the listeners that are still on the signals it watches. */
export const listenerCount = () => {
	let count = 0;
	const watch = (signal: AbortSignal): void => {
		const live = new Set<unknown>();
		const add = signal.addEventListener.bind(signal);
		const remove = signal.removeEventListener.bind(signal);
		Object.assign(signal, {
			addEventListener: (...args: Parameters<typeof add>) => {
				live.add(args[1]);
				count += 1;
				add(args[0], args[1], args[2]);
			},
			removeEventListener: (...args: Parameters<typeof remove>) => {
				if (live.delete(args[1])) {
					count -= 1;
				}
				remove(args[0], args[1], args[2]);
			},
		});
	};
	return { count: (): number => count, watch };
};

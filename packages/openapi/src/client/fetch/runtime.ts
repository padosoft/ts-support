import { abortReason } from "./abort";
import { randomId } from "./random-id";
import type { Fetch } from "./types";

/** What the client needs from the platform it runs on. */
export interface ClientRuntime {
	/** Called without `this`. */
	readonly fetch: Fetch;
	/** Milliseconds since 1970. `Retry-After` dates are compared with it. */
	readonly now: () => number;
	/** A new random identifier. */
	readonly randomId: () => string;
	/** Waits. Rejects with the signal's reason as soon as the signal aborts. */
	readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
}

/** A longer delay makes `setTimeout` fire at once. */
const MAX_TIMER_MS = 2_147_483_647;

const sleep = (ms: number, signal?: AbortSignal): Promise<void> =>
	new Promise<void>((resolve, reject) => {
		if (signal?.aborted) {
			reject(abortReason(signal));
			return;
		}

		let left = ms;
		let timer: ReturnType<typeof setTimeout>;
		const stop = (): void => {
			clearTimeout(timer);

			if (signal) {
				reject(abortReason(signal));
			}
		};
		const next = (): void => {
			const step = Math.min(left, MAX_TIMER_MS);
			left -= step;
			timer = setTimeout(() => {
				if (left > 0) {
					next();
					return;
				}

				signal?.removeEventListener("abort", stop);
				resolve();
			}, step);
		};

		signal?.addEventListener("abort", stop, { once: true });
		next();
	});

/** Uses the globals, looked up on each use, so they can be replaced later. */
export const defaultRuntime: ClientRuntime = {
	fetch: (input, init) => fetch(input, init),
	now: () => Date.now(),
	randomId,
	sleep,
};

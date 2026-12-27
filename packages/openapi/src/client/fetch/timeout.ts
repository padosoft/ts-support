import { abortReason, discard, ignore, untilAbort } from "./abort";
import { anySignal } from "./any-signal";
import { followBody } from "./follow-body";
import { keepWith, remember, stateOf } from "./request-state";
import { defaultRuntime } from "./runtime";
import type { FetchPolicy } from "./types";

/** The call did not answer in time. An abort by the caller keeps its own reason. */
export class TimeoutError extends Error {
	override readonly name = "TimeoutError";
	readonly ms: number;

	constructor(ms: number) {
		super(`No answer within ${ms} ms.`);
		this.ms = ms;
	}
}

/**
 * Limits the whole call, waits and retries included, until the status and the
 * headers have arrived. It does not cover reading the body: a slow download or a
 * stream that stops can hang there, and only the caller's own signal ends it.
 * Put it first so that it covers the other policies.
 */
export const timeout = ({ ms }: { readonly ms: number }): FetchPolicy => ({
	name: "timeout",
	wrap:
		(next, runtime = defaultRuntime) =>
		async (request) => {
			const caller = request.signal;

			if (caller.aborted) {
				throw abortReason(caller);
			}

			const expired = new AbortController();
			const done = new AbortController();
			const link = anySignal(caller, expired.signal);
			const state = stateOf(request);
			const deadline = runtime.now() + ms;
			const bounded = remember(new Request(request, { signal: link.signal }), {
				deadline: Math.min(deadline, state.deadline ?? deadline),
				oneShot: state.oneShot,
			});

			keepWith(bounded, request, link.signal);

			runtime.sleep(ms, done.signal).then(() => {
				if (!done.signal.aborted) {
					expired.abort(new TimeoutError(ms));
				}
			}, ignore);

			const work = next(bounded);

			try {
				const response = await untilAbort(work, link.signal);

				// Added by hand, the link stays until the body no longer needs it.
				return link.manual
					? followBody(response, { onEnd: link.unlink })
					: response;
			} catch (error) {
				link.unlink();

				if (link.signal.aborted) {
					// An answer may still arrive from a step that ignores the signal.
					work.then(discard, ignore);
					throw abortReason(link.signal);
				}

				throw error;
			} finally {
				done.abort();
			}
		},
});

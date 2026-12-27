import { discard } from "./abort";
import { cloneRequest, stateOf } from "./request-state";

/** Hands out a request as many times as it can be sent. */
export interface Replay {
	/** Whether a copy can be sent again after the first one. */
	readonly possible: boolean;
	/** Throws away the copy that was kept and never sent. */
	readonly release: () => void;
	/** The request to send now. With `keep`, a copy stays for later. */
	readonly take: (keep: boolean) => Request;
}

/**
 * Keeps a copy of a request before its body is read. A body that the caller gave
 * as a stream is never copied, so it is neither buffered nor sent twice.
 */
export const replayOf = (request: Request): Replay => {
	const possible = !stateOf(request).oneShot;
	let spare: Request | undefined = request;

	return {
		possible,
		release: () => {
			discard(spare);
			spare = undefined;
		},
		take: (keep) => {
			const current = spare;

			if (!current) {
				throw new Error("The request cannot be sent again.");
			}

			spare = keep && possible ? cloneRequest(current) : undefined;

			return current;
		},
	};
};

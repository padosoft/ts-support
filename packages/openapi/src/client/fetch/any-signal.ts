import { abortReason } from "./abort";

/** A signal that follows two others. */
export interface LinkedSignal {
	/** Listeners were added by hand, so `unlink` has something to remove. */
	readonly manual: boolean;
	readonly signal: AbortSignal;
	/** Removes what was added by hand. Call it when no body is left to stop. */
	readonly unlink: () => void;
}

/**
 * Aborts when either signal does, with that signal's reason. Where the platform
 * has `AbortSignal.any`, nothing has to be removed afterwards.
 */
export const anySignal = (
	first: AbortSignal,
	second: AbortSignal,
): LinkedSignal => {
	if (typeof AbortSignal.any === "function") {
		return {
			manual: false,
			signal: AbortSignal.any([first, second]),
			unlink: () => {
				// The platform holds the link weakly.
			},
		};
	}

	const controller = new AbortController();
	const sources = [first, second];
	const stops = sources.map((source) => (): void => {
		controller.abort(abortReason(source));
	});
	const unlink = (): void => {
		for (const [index, source] of sources.entries()) {
			const stop = stops[index];

			if (stop) {
				source.removeEventListener("abort", stop);
			}
		}
	};

	for (const [index, source] of sources.entries()) {
		const stop = stops[index];

		if (source.aborted) {
			stop?.();
		} else if (stop) {
			source.addEventListener("abort", stop, { once: true });
		}
	}

	return { manual: true, signal: controller.signal, unlink };
};

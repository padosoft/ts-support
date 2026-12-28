/** Does nothing. Used where a failure is already handled elsewhere. */
export const ignore = (): void => {
	// Nothing to do.
};

/** Why a signal was aborted, also where signals carry no reason. */
export const abortReason = (signal: AbortSignal): unknown => {
	if (signal.reason !== undefined) {
		return signal.reason;
	}

	const error = new Error("The operation was aborted.");
	error.name = "AbortError";

	return error;
};

/**
 * Waits for `work`, but stops waiting as soon as the signal aborts. The work
 * itself goes on. No listener stays on the signal afterwards.
 */
export const untilAbort = <Value>(
	work: Promise<Value>,
	signal: AbortSignal,
): Promise<Value> =>
	new Promise<Value>((resolve, reject) => {
		const stop = (): void => {
			reject(abortReason(signal));
		};

		if (signal.aborted) {
			work.catch(ignore);
			stop();
			return;
		}

		signal.addEventListener("abort", stop, { once: true });
		work.then(
			(value) => {
				signal.removeEventListener("abort", stop);
				resolve(value);
			},
			(error: unknown) => {
				signal.removeEventListener("abort", stop);
				reject(error);
			},
		);
	});

/** Frees the connection behind an answer that nobody will read. */
export const discard = (message: Request | Response | undefined): void => {
	message?.body?.cancel().catch(ignore);
};

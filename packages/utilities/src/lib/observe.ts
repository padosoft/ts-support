/**
 * Watches an operation, to trace or log it: called when it starts, it returns the
 * function that takes its result.
 */
export type OperationObserver<A extends unknown[], R> = (
	...args: A
) => ((result: R) => void) | undefined;

/**
 * Starts observing an operation and returns the function that ends it, which
 * hands the result back. Whatever the observer throws is dropped: observing must
 * never break what it watches.
 *
 * @example
 * const finish = startObservation(observer, "download");
 * return finish(await download());
 */
export const startObservation = <A extends unknown[], R>(
	observer: OperationObserver<A, R> | undefined,
	...args: A
): ((result: R) => R) => {
	let report: ((result: R) => void) | undefined;
	try {
		report = observer?.(...args);
	} catch {
		// The operation goes on unobserved.
	}
	return (result) => {
		try {
			report?.(result);
		} catch {
			// The same.
		}
		return result;
	};
};

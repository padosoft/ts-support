export const inspectSettledPromiseResults = <T>(
	results: PromiseSettledResult<T>[],
): { fulfilled: T[]; rejected: unknown[] } => {
	const fulfilled = results
		.filter((r): r is PromiseFulfilledResult<T> => r.status === "fulfilled")
		.map((r) => r.value);

	const rejected = results
		.filter((r): r is PromiseRejectedResult => r.status === "rejected")
		.map((r) => r.reason);

	return { fulfilled, rejected };
};

export const withTimeout = async <T>(
	promise: Promise<T>,
	ms: number,
	message?: string,
): Promise<T> => {
	let timeout: ReturnType<typeof setTimeout> | undefined;

	const timeoutPromise = new Promise<never>((_, reject) => {
		timeout = setTimeout(
			() => reject(new Error(message ?? `Promise timed out after ${ms}ms`)),
			ms,
		);
	});

	try {
		return await Promise.race([promise, timeoutPromise]);
	} finally {
		clearTimeout(timeout);
	}
};

/** Maps `items` through `fn` with at most `limit` calls in flight; results keep input order. */
export const mapLimit = async <T, R>(
	items: T[],
	limit: number,
	fn: (item: T) => Promise<R>,
): Promise<R[]> => {
	const results: R[] = new Array(items.length) as R[];
	let idx = 0;
	await Promise.all(
		Array.from({ length: Math.min(limit, items.length) }, async () => {
			while (true) {
				const i = idx++;
				if (i >= items.length) break;
				results[i] = await fn(items[i] as T);
			}
		}),
	);
	return results;
};

/**
 * Wraps an async function so that calls made while one is running share its
 * promise instead of starting another. The shared run keeps the arguments of the
 * call that started it.
 */
export const singleFlight = <A extends unknown[], R>(
	fn: (...args: A) => Promise<R>,
): ((...args: A) => Promise<R>) => {
	let pending: Promise<R> | undefined;
	const clear = (): void => {
		pending = undefined;
	};
	return (...args) => {
		pending ??= fn(...args).finally(clear);
		return pending;
	};
};

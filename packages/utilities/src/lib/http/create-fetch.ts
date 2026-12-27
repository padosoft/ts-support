import { isConnectionLost } from "./network-errors";
import { parseRetryAfter } from "./retry-after";

export const DEFAULT_REQUEST_TIMEOUT_MS = 20_000;

/** Safe methods (RFC 9110 §9.2.1): sending one twice changes nothing. */
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const RETRY_STATUSES = new Set([408, 429, 502, 503, 504]);

export interface CreateFetchOptions {
	/** Deadline for the whole call, retries included. Default 20 s. */
	timeoutMs?: number;
	/** Retries of a safe request answered 408, 429, 502, 503 or 504. Default 0. */
	retries?: number;
	/** A longer `Retry-After` is not waited for: the response is returned. Default 10 s. */
	maxRetryAfterMs?: number;
	/** Default: `globalThis.fetch`, looked up at each call. */
	fetch?: typeof fetch;
}

const timeoutSignal = (ms: number) => {
	const statics = AbortSignal as { timeout?: (ms: number) => AbortSignal };
	if (typeof statics.timeout === "function") {
		return { signal: AbortSignal.timeout(ms), clear: () => {} };
	}
	const controller = new AbortController();
	const id = setTimeout(() => controller.abort(), ms);
	return { signal: controller.signal, clear: () => clearTimeout(id) };
};

const anySignal = (signals: AbortSignal[]): AbortSignal => {
	const statics = AbortSignal as {
		any?: (signals: AbortSignal[]) => AbortSignal;
	};
	if (typeof statics.any === "function") return AbortSignal.any(signals);
	const controller = new AbortController();
	const abort = () => {
		controller.abort();
		for (const signal of signals) signal.removeEventListener("abort", abort);
	};
	for (const signal of signals) {
		if (signal.aborted) {
			abort();
			break;
		}
		signal.addEventListener("abort", abort);
	}
	return controller.signal;
};

/** Waits, or rejects as soon as the signal aborts. */
const delay = (ms: number, signal: AbortSignal) =>
	new Promise<void>((resolve, reject) => {
		const abort = () => {
			clearTimeout(id);
			reject(signal.reason);
		};
		const id = setTimeout(() => {
			signal.removeEventListener("abort", abort);
			resolve();
		}, ms);
		if (signal.aborted) return abort();
		signal.addEventListener("abort", abort, { once: true });
	});

/**
 * A `fetch` that cannot hang: it aborts after `timeoutMs`, keeping the caller's
 * own signal. A safe request is repeated once when a reused socket drops, and up
 * to `retries` times on a temporary status, honouring `Retry-After`. Other
 * methods are never repeated.
 */
export const createFetch = ({
	timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
	retries = 0,
	maxRetryAfterMs = 10_000,
	fetch: baseFetch,
}: CreateFetchOptions = {}): typeof fetch => {
	const run = async (
		input: Parameters<typeof fetch>[0],
		init?: Parameters<typeof fetch>[1],
	): Promise<Response> => {
		const timeout = timeoutSignal(timeoutMs);
		const request =
			typeof Request !== "undefined" && input instanceof Request
				? input
				: undefined;
		const caller = init?.signal ?? request?.signal;
		const signal = caller
			? anySignal([caller, timeout.signal])
			: timeout.signal;
		const method = (init?.method ?? request?.method ?? "GET").toUpperCase();
		const safe = SAFE_METHODS.has(method);
		const send = () => {
			const target = baseFetch ?? globalThis.fetch;
			// React Native's polyfill drops the Request's method, headers and body
			// when a second argument is given, so merge into one Request.
			return request
				? target(new Request(request, { ...init, signal }))
				: target(input, { ...init, signal });
		};

		let reconnected = false;
		let attempt = 0;
		try {
			while (true) {
				let response: Response;
				try {
					response = await send();
				} catch (error) {
					if (!safe || reconnected || signal.aborted) throw error;
					if (!isConnectionLost(error)) throw error;
					reconnected = true;
					continue;
				}
				if (!safe || attempt >= retries) return response;
				if (!RETRY_STATUSES.has(response.status)) return response;
				const wait =
					parseRetryAfter(response.headers.get("retry-after")) ??
					500 * 2 ** attempt;
				if (wait > maxRetryAfterMs) return response;
				attempt++;
				response.body?.cancel().catch(() => {});
				await delay(wait, signal);
			}
		} finally {
			timeout.clear();
		}
	};
	return run as typeof fetch;
};

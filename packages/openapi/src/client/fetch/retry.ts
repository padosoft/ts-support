import { abortReason, discard } from "./abort";
import { fromElsewhere } from "./from-elsewhere";
import { problemCode } from "./problem-code";
import { replayOf } from "./replay";
import { stateOf } from "./request-state";
import { retryAfterMs } from "./retry-after";
import { defaultRuntime } from "./runtime";
import type { FetchPolicy } from "./types";

/** How often and how long to try again. */
export interface RetryOptions {
	/** Tries in total, the first one included. Defaults to 3. */
	readonly attempts?: number;
	/** The longest first wait. It doubles each time. Defaults to 300 ms. */
	readonly baseDelayMs?: number;
	/** The longest wait, unless `Retry-After` asks for more. Defaults to 10 s. */
	readonly maxDelayMs?: number;
	/** A number from 0 up to 1, for the jitter. */
	readonly random?: () => number;
}

/** Which failures allow another try. */
interface Allowed {
	/** 429: the server certainly did not run the request. */
	readonly busy: boolean;
	/** The first request with this key is still running. */
	readonly inProgress: boolean;
	/** Failures after which the server may have done the work. */
	readonly uncertain: boolean;
}

const UNCERTAIN_STATUSES = [408, 502, 503, 504];
const REPEATABLE_METHODS = ["GET", "HEAD", "PUT", "DELETE"];

const allowedFor = (request: Request): Allowed => {
	const method = request.method.toUpperCase();
	const hasKey = request.headers.has("idempotency-key");
	// A retry after a lost answer would report 412 for a change that worked.
	const conditional = request.headers.has("if-match");
	const repeatable =
		!conditional &&
		(REPEATABLE_METHODS.includes(method) || (method === "POST" && hasKey));

	return {
		busy: repeatable || conditional || method === "PATCH",
		inProgress: !conditional && hasKey,
		uncertain: repeatable,
	};
};

const mayRetry = async (
	response: Response,
	allowed: Allowed,
): Promise<boolean> => {
	if (response.status === 429 && allowed.busy) {
		return true;
	}

	if (UNCERTAIN_STATUSES.includes(response.status)) {
		return allowed.uncertain;
	}

	if (!allowed.inProgress || response.status < 400) {
		return false;
	}

	const code = await problemCode(response);

	return code === "idempotency_in_progress" || code === "idempotencyInProgress";
};

/**
 * Tries again when that cannot repeat the work: `GET`, `HEAD`, `PUT`, `DELETE`
 * and `POST` with an `Idempotency-Key`, after a network failure, 408, 429, 502,
 * 503 or 504. `PATCH` and requests with `If-Match` only after 429. A wait that
 * would pass the time limit is not started: the last answer or failure is the
 * result.
 */
export const retry = ({
	attempts = 3,
	baseDelayMs = 300,
	maxDelayMs = 10_000,
	random = Math.random,
}: RetryOptions = {}): FetchPolicy => ({
	name: "retry",
	wrap:
		(next, runtime = defaultRuntime) =>
		async (request) => {
			const allowed = allowedFor(request);

			if (!(allowed.busy || allowed.inProgress || allowed.uncertain)) {
				return await next(request);
			}

			const replay = replayOf(request);
			const { signal } = request;

			/** The wait before the next try, or nothing when there is no time for it. */
			const delay = (attempt: number, asked = 0): number | undefined => {
				const ceiling = Math.min(maxDelayMs, baseDelayMs * 2 ** (attempt - 1));
				const ms = Math.max(random() * ceiling, asked);
				const { deadline } = stateOf(request);

				return deadline !== undefined && runtime.now() + ms >= deadline
					? undefined
					: ms;
			};

			const pause = async (ms: number): Promise<void> => {
				await runtime.sleep(ms, signal);

				if (signal.aborted) {
					throw abortReason(signal);
				}
			};

			try {
				for (let attempt = 1; ; attempt += 1) {
					const canRepeat = replay.possible && attempt < attempts;
					const current = replay.take(canRepeat);
					let response: Response;

					try {
						// attempts follow each other
						response = await next(current);
					} catch (error) {
						const stopped =
							signal.aborted ||
							(error instanceof Error && error.name === "AbortError");
						const ms =
							!stopped && canRepeat && allowed.uncertain
								? delay(attempt)
								: undefined;

						if (ms === undefined) {
							throw error;
						}

						// waits before the next try
						await pause(ms);
						continue;
					}

					if (
						!canRepeat ||
						fromElsewhere(response, request) ||
						!(await mayRetry(response, allowed))
					) {
						return response;
					}

					const ms = delay(attempt, retryAfterMs(response, runtime.now()));

					if (ms === undefined) {
						return response;
					}

					discard(response);
					// waits before the next try
					await pause(ms);
				}
			} finally {
				replay.release();
			}
		},
});

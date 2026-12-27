// When to try a delivery again. The schedule is that of the specification.

/** What one attempt led to. */
export type DeliveryOutcome =
	| "delivered"
	| "gone"
	| "internal_error"
	| "no_answer"
	| "rejected"
	| "server_error"
	| "throttled"
	| "unauthorized"
	| "unsafe_target";

export interface RetryPolicy {
	/** Waits in seconds. The last one repeats. */
	readonly backoffSeconds: readonly number[];
	/** Attempts before giving up on a receiver that is set up wrongly. */
	readonly clientErrorAttempts: number;
	readonly maxAgeSeconds: number;
	/** Shorter, because a wrong clock or a new key usually repairs itself. */
	readonly unauthorizedMaxAgeSeconds: number;
}

/** 1, 5 and 15 minutes, 1, 3 and 6 hours, then every 12 hours, for 3 days. */
export const DEFAULT_RETRY_POLICY: RetryPolicy = {
	backoffSeconds: [60, 300, 900, 3600, 10_800, 21_600, 43_200],
	clientErrorAttempts: 4,
	maxAgeSeconds: 259_200,
	unauthorizedMaxAgeSeconds: 86_400,
};

const MIN_RETRY_AFTER = 5;

/** What has happened to one delivery. Save it with the event. */
export interface DeliveryState {
	readonly attempts: number;
	/** Of those, answers that blame the request or the address. */
	readonly clientErrors: number;
	/** ISO 8601, as `Date.prototype.toISOString` writes it. */
	readonly firstAttemptAt: string;
	/** When the answers became 401, if they still are. ISO 8601. */
	readonly unauthorizedSince?: string | undefined;
}

const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/u;
/** Three hundred years: more is a mistake, and would leave the range of dates. */
const MAX_SECONDS = 10_000_000_000;

const isTime = (value: unknown): boolean =>
	typeof value === "string" &&
	ISO.test(value) &&
	!Number.isNaN(Date.parse(value));

const isCount = (value: unknown): boolean =>
	typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

/**
 * Refuses a saved state or a policy that no next time can be worked out from.
 *
 * @throws {TypeError} Before anything is sent.
 */
export const checkRetryInput = (
	state: DeliveryState | null | undefined,
	policy: RetryPolicy,
): void => {
	if (state !== undefined && state !== null) {
		const { attempts, clientErrors, firstAttemptAt, unauthorizedSince } = state;
		if (
			!isCount(attempts) ||
			!isCount(clientErrors) ||
			!isTime(firstAttemptAt) ||
			(unauthorizedSince !== undefined && !isTime(unauthorizedSince))
		) {
			throw new TypeError(
				"Expected the delivery state of an earlier result: two counts and an ISO 8601 `firstAttemptAt`.",
			);
		}
	}
	const seconds = [
		...policy.backoffSeconds,
		policy.maxAgeSeconds,
		policy.unauthorizedMaxAgeSeconds,
	];
	if (
		seconds.some((value) => !(value >= 0 && value <= MAX_SECONDS)) ||
		!(policy.clientErrorAttempts >= 0)
	) {
		throw new TypeError(
			"Expected a retry policy with counts and seconds that are not negative.",
		);
	}
};

/**
 * The time of the next attempt as ISO 8601 text, or `undefined` to stop.
 *
 * @throws {TypeError} When the state or the policy is not usable.
 * @param outcome - What the last attempt led to.
 * @param state - The attempts made so far, the last one included.
 */
export const nextAttemptAt = (
	outcome: DeliveryOutcome,
	state: DeliveryState,
	{
		now,
		policy = DEFAULT_RETRY_POLICY,
		retryAfterSeconds,
	}: {
		readonly now: Date;
		readonly policy?: RetryPolicy;
		readonly retryAfterSeconds?: number | undefined;
	},
): string | undefined => {
	checkRetryInput(state, policy);
	const { attempts, clientErrors, firstAttemptAt, unauthorizedSince } = state;
	if (outcome === "delivered" || outcome === "gone") {
		return undefined;
	}
	let deadline = Date.parse(firstAttemptAt) + policy.maxAgeSeconds * 1000;
	if (outcome === "unauthorized") {
		const since = unauthorizedSince
			? Date.parse(unauthorizedSince)
			: now.getTime();
		deadline = Math.min(
			deadline,
			since + policy.unauthorizedMaxAgeSeconds * 1000,
		);
	}
	const misconfigured =
		(outcome === "rejected" || outcome === "unsafe_target") &&
		clientErrors >= policy.clientErrorAttempts;

	if (misconfigured || now.getTime() >= deadline) {
		return undefined;
	}
	const { backoffSeconds } = policy;
	const wait =
		retryAfterSeconds === undefined
			? (backoffSeconds[
					Math.min(Math.max(attempts, 1), backoffSeconds.length) - 1
				] ?? MIN_RETRY_AFTER)
			: Math.max(MIN_RETRY_AFTER, retryAfterSeconds);

	// The last attempt happens at the deadline, not after it.
	return new Date(
		Math.min(now.getTime() + wait * 1000, deadline),
	).toISOString();
};

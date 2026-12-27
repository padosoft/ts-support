// `RateLimit` and `RateLimit-Policy`, after draft-ietf-httpapi-ratelimit-headers-12.
import type { EndpointDetails } from "../index";

import type { Actor } from "./actor";

/** Where a caller stands against one limit. */
export interface RateLimitStatus {
	readonly allowed: boolean;
	/** Name of the limit, in printable ASCII. */
	readonly policy: string;
	/** Requests allowed in a window. */
	readonly quota: number;
	/** Requests still available. */
	readonly remaining: number;
	/** Seconds within which `remaining` applies. */
	readonly resetSeconds?: number;
	/** Seconds to wait when refused. Never less than `resetSeconds`. */
	readonly retryAfterSeconds?: number;
	/** Length of the window in seconds. */
	readonly windowSeconds?: number;
}

/** Counts requests. */
export interface RateLimiter<Context = unknown> {
	/** Counts one request. Returns `undefined` when no limit applies to it. */
	readonly check: (args: {
		readonly actor: Actor | undefined;
		readonly context: Context;
		readonly endpoint: EndpointDetails;
		readonly request: Request;
	}) => Promise<RateLimitStatus | undefined> | RateLimitStatus | undefined;
}

const count = (value: number): number => Math.max(0, Math.floor(value));

const seconds = (value: number): number => Math.max(1, Math.ceil(value));

/** The two header fields that describe a limit, and `Retry-After` when refused. */
export const rateLimitHeaders = (
	status: RateLimitStatus,
): Readonly<Record<string, string>> => {
	const { quota, remaining, resetSeconds, windowSeconds } = status;

	if (!/^[ -~]+$/u.test(status.policy)) {
		throw new Error(
			`Expected a limit name in printable ASCII, found "${status.policy}".`,
		);
	}

	// A Structured Field String.
	const name = `"${status.policy.replaceAll(/["\\]/gu, "\\$&")}"`;
	const window =
		windowSeconds === undefined ? "" : `;w=${seconds(windowSeconds)}`;
	const reset = resetSeconds === undefined ? "" : `;w=${count(resetSeconds)}`;
	const headers: Record<string, string> = {
		"ratelimit-policy": `${name};q=${count(quota)}${window}`,
		ratelimit: `${name};a=${count(remaining)}${reset}`,
	};

	if (!status.allowed) {
		headers["retry-after"] = String(
			seconds(
				Math.max(
					status.retryAfterSeconds ?? 0,
					resetSeconds ?? windowSeconds ?? 60,
				),
			),
		);
	}

	return headers;
};

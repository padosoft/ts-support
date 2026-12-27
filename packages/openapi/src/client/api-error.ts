import type { BuiltInErrorCode, Problem } from "../index";

import { retryAfterMs } from "./fetch/retry-after";

/** Built-in failures every endpoint can return, next to its own. */
export type AnyProblem = {
	[Code in BuiltInErrorCode]: Problem<Code>;
}[BuiltInErrorCode];

/** The server answered with an error. */
export class ApiError<Body extends Problem = Problem> extends Error {
	override readonly name = "ApiError";
	/** The endpoint that failed. */
	readonly endpointId: string;
	readonly problem: Body;
	/** When the server asked to be called again, if it did. */
	readonly retryAfter: Date | undefined;
	readonly status: number;

	constructor(
		endpointId: string,
		problem: Body,
		response?: Pick<Response, "headers">,
	) {
		super(problem.detail);
		this.endpointId = endpointId;
		this.problem = problem;
		this.status = problem.status;
		const now = Date.now();
		const wait = response && retryAfterMs(response, now);
		this.retryAfter = wait === undefined ? undefined : new Date(now + wait);
	}

	/**
	 * Checks which error this is. Inside the `if`, `problem.details` has the right type.
	 *
	 * @example
	 * if (error.is("bookNotFound")) { ... }
	 */
	is<Code extends Body["code"]>(
		code: Code,
	): this is ApiError<Extract<Body, { readonly code: Code }>> {
		return this.problem.code === code;
	}
}

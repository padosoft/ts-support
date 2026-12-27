/** Error bodies as RFC 9457, "Problem Details for HTTP APIs". */

import { parseRetryAfter } from "./retry-after";

export interface ProblemDetails {
	/** A URI naming the kind of problem; `about:blank` when the server sent none. */
	type: string;
	title?: string;
	status?: number;
	detail?: string;
	instance?: string;
	/** Extension members of the API. */
	[member: string]: unknown;
}

const MEDIA_TYPE = /^application\/problem\+json\s*(;|$)/i;

/**
 * The problem in a parsed body, or `undefined` if it is not an object. A
 * standard member of the wrong type is ignored, as the RFC asks.
 */
export const toProblemDetails = (body: unknown): ProblemDetails | undefined => {
	if (typeof body !== "object" || body === null || Array.isArray(body)) return;
	const { type, title, status, detail, instance, ...extensions } =
		body as Record<string, unknown>;
	return {
		...extensions,
		type: typeof type === "string" && type ? type : "about:blank",
		...(typeof title === "string" && { title }),
		...(typeof status === "number" && { status }),
		...(typeof detail === "string" && { detail }),
		...(typeof instance === "string" && { instance }),
	};
};

/**
 * Reads a `application/problem+json` response, leaving its body unread for the
 * caller. `undefined` for any other content type or an unreadable body.
 */
export const readProblemDetails = async (
	response: Response,
): Promise<ProblemDetails | undefined> => {
	if (!MEDIA_TYPE.test(response.headers.get("content-type") ?? "")) return;
	try {
		return toProblemDetails(await response.clone().json());
	} catch {
		return;
	}
};

/** A response that was not successful. */
export class HttpError extends Error {
	readonly status: number;
	readonly problem: ProblemDetails | undefined;
	/** From `Retry-After`, in milliseconds. */
	readonly retryAfterMs: number | undefined;

	constructor(response: Response, problem?: ProblemDetails) {
		super(problem?.detail ?? problem?.title ?? `HTTP ${response.status}`);
		this.name = "HttpError";
		this.status = response.status;
		this.problem = problem;
		this.retryAfterMs = parseRetryAfter(response.headers.get("retry-after"));
	}
}

/** Builds the `HttpError` of a failed response, with its problem details. */
export const toHttpError = async (response: Response): Promise<HttpError> =>
	new HttpError(response, await readProblemDetails(response));

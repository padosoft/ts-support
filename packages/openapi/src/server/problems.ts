import type {
	Conventions,
	EndpointDetails,
	ErrorConfig,
	ProblemExtra,
} from "../internal";
import {
	applyCodeCase,
	builtInErrors,
	ContractError,
	createProblem,
	findBuiltInError,
	toCodeCase,
} from "../internal";

/** Seconds sent in `Retry-After` when a built-in error that needs it gives none. */
const RETRY_AFTER: Readonly<Record<string, string>> = {
	idempotencyInProgress: "1",
	rateLimited: "60",
	unavailable: "5",
};

/**
 * Names one failure. It only has to be unique, and `randomUUID` is missing
 * outside secure contexts, such as a page served over plain HTTP.
 */
export const newInstance = (): string =>
	`urn:uuid:${
		globalThis.crypto?.randomUUID?.() ??
		"10000000-1000-4000-8000-100000000000".replaceAll(/[018]/gu, (digit) =>
			(Number(digit) ^ ((Math.random() * 16) >> (Number(digit) / 4))).toString(
				16,
			),
		)
	}`;

/**
 * Builds an `application/problem+json` response.
 *
 * @param conventions - Gives the case of built-in codes and the start of `type`.
 */
export const problemResponse = (
	error: ErrorConfig,
	extra?: ProblemExtra,
	headers?: Readonly<Record<string, string>>,
	conventions?: Conventions,
): Response => {
	const builtIn = findBuiltInError(error.code);
	const retryAfter = builtIn ? RETRY_AFTER[builtIn.code] : undefined;

	return Response.json(createProblem(error, extra, conventions), {
		headers: {
			...(retryAfter ? { "retry-after": retryAfter } : undefined),
			...headers,
			...extra?.headers,
			"content-type": "application/problem+json",
		},
		status: error.status,
	});
};

/** How the server tells a known error from a failure, and answers either. */
export interface Problems {
	/** The declared or built-in error to answer with, or `undefined` for a failure. */
	readonly expected: (
		error: unknown,
		endpoint: EndpointDetails,
	) => ContractError | undefined;
	/** The answer to what was thrown. A failure is reported, then hidden. */
	readonly toProblem: (
		error: unknown,
		endpoint: EndpointDetails,
		instance: string,
	) => Response;
}

/** Turns what was thrown into answers. */
export const createProblems = (
	conventions: Conventions | undefined,
	onError: (
		error: unknown,
		endpoint: EndpointDetails,
		instance: string,
	) => void,
): Problems => {
	const expected: Problems["expected"] = (error, endpoint) =>
		error instanceof ContractError &&
		(findBuiltInError(error.definition.code) ||
			Object.hasOwn(
				endpoint.error,
				applyCodeCase(error.definition, conventions).code,
			))
			? error
			: undefined;

	const toProblem: Problems["toProblem"] = (error, endpoint, instance) => {
		const known = expected(error, endpoint);

		if (known) {
			return problemResponse(
				known.definition,
				{ ...known.extra, instance },
				undefined,
				conventions,
			);
		}

		onError(error, endpoint, instance);

		return problemResponse(
			builtInErrors.internalError.def,
			{ instance },
			undefined,
			conventions,
		);
	};

	return { expected, toProblem };
};

/** Throws the error a handler names with `fail`. */
export const failWith = (
	endpoint: EndpointDetails,
	conventions: Conventions | undefined,
	code: string,
	extra?: ProblemExtra,
): never => {
	const builtIn = findBuiltInError(code);
	const definition =
		endpoint.error[code] ??
		endpoint.error[toCodeCase(code, conventions?.def.codeCase)] ??
		builtIn;

	if (!definition) {
		throw new Error(
			`Expected an error declared by "${endpoint.id}", found "${code}".`,
		);
	}

	throw new ContractError(
		{ "~definedBy": "defineError", def: definition },
		extra,
	);
};

import { checkKeys, type KeyList, type NoUnknownKeys } from "./check-keys";
import type { Conventions } from "./conventions";
import { toCodeCase } from "./conventions";
import type { AnySchema, SchemaOutput, ValidationIssue } from "./schema";

export interface ErrorConfig {
	/** Stable identifier. Clients branch on this, never on the text. */
	readonly code: string;
	readonly description: string;
	/** Extra data sent with the error. */
	readonly details?: AnySchema;
	/** What the caller can do about it. */
	readonly resolution: string;
	readonly status: number;
}

const ERROR_KEYS: KeyList<ErrorConfig> = {
	code: true,
	description: true,
	details: true,
	resolution: true,
	status: true,
};

/** A failure an endpoint can answer with. Made with {@link defineError}. */
export interface ErrorDefinition<Config extends ErrorConfig = ErrorConfig> {
	readonly "~definedBy": "defineError";
	readonly def: Config;
}

/**
 * Defines an error once, to be listed by every endpoint or group that can return it.
 *
 * @example
 * defineError({
 *   code: "bookNotFound",
 *   status: 404,
 *   description: "The book does not exist.",
 *   resolution: "List the books again.",
 * })
 */
export const defineError = <const Config extends ErrorConfig>(
	config: Config & NoUnknownKeys<Config, keyof ErrorConfig>,
): ErrorDefinition<Config> => {
	checkKeys(config, ERROR_KEYS, `defineError "${config.code}"`);

	return { "~definedBy": "defineError", def: config };
};

/** The body of every error, following RFC 9457 (`application/problem+json`). */
export interface Problem<
	Code extends string = string,
	Status extends number = number,
	Details = unknown,
> {
	readonly code: Code;
	readonly detail: string;
	readonly details?: Details;
	/** Names this one failure. A person sends it to support. */
	readonly instance?: string;
	readonly issues?: readonly ValidationIssue[];
	readonly resolution: string;
	readonly status: Status;
	readonly title: string;
	readonly type: string;
}

/** The problem body that matches an error definition. */
export type ProblemOf<Definition extends ErrorDefinition> =
	Definition extends ErrorDefinition
		? Problem<
				Definition["def"]["code"],
				Definition["def"]["status"],
				Definition["def"]["details"] extends AnySchema
					? SchemaOutput<Definition["def"]["details"]>
					: undefined
			>
		: never;

/** The type of one built-in error: its code and status stay literal. */
type BuiltIn<Code extends string, Status extends number> = ErrorDefinition<{
	readonly code: Code;
	readonly description: string;
	readonly resolution: string;
	readonly status: Status;
}>;

const builtIn = <const Code extends string, const Status extends number>(
	code: Code,
	status: Status,
	description: string,
	resolution: string,
): BuiltIn<Code, Status> => ({
	// Not `defineError`: a client bundle would carry its key checks.
	"~definedBy": "defineError",
	def: { code, description, resolution, status },
});

/**
 * Failures the server itself can produce. The keys and codes are camelCase;
 * conventions with `codeCase: "snake_case"` change the codes that are sent.
 */
export const builtInErrors: {
	readonly forbidden: BuiltIn<"forbidden", 403>;
	readonly idempotencyInProgress: BuiltIn<"idempotencyInProgress", 409>;
	readonly idempotencyKeyMissing: BuiltIn<"idempotencyKeyMissing", 400>;
	readonly idempotencyKeyReused: BuiltIn<"idempotencyKeyReused", 422>;
	readonly internalError: BuiltIn<"internalError", 500>;
	readonly invalidJson: BuiltIn<"invalidJson", 400>;
	readonly methodNotAllowed: BuiltIn<"methodNotAllowed", 405>;
	readonly notFound: BuiltIn<"notFound", 404>;
	readonly payloadTooLarge: BuiltIn<"payloadTooLarge", 413>;
	readonly positionExpired: BuiltIn<"positionExpired", 410>;
	readonly preconditionFailed: BuiltIn<"preconditionFailed", 412>;
	readonly preconditionRequired: BuiltIn<"preconditionRequired", 428>;
	readonly rateLimited: BuiltIn<"rateLimited", 429>;
	readonly routeNotFound: BuiltIn<"routeNotFound", 404>;
	readonly stepUpRequired: BuiltIn<"stepUpRequired", 401>;
	readonly unauthorized: BuiltIn<"unauthorized", 401>;
	readonly unavailable: BuiltIn<"unavailable", 503>;
	readonly unsupportedMediaType: BuiltIn<"unsupportedMediaType", 415>;
	readonly validationFailed: BuiltIn<"validationFailed", 422>;
} = {
	forbidden: builtIn(
		"forbidden",
		403,
		"The caller is not allowed to do this.",
		"Do not repeat the request unchanged. `detail` says why it was refused, as far as the server tells.",
	),
	idempotencyInProgress: builtIn(
		"idempotencyInProgress",
		409,
		"The first request with this Idempotency-Key is still running.",
		"Wait, then send the same request with the same key.",
	),
	idempotencyKeyMissing: builtIn(
		"idempotencyKeyMissing",
		400,
		"This operation needs an Idempotency-Key header.",
		"Send a new unique key, and keep it when you retry.",
	),
	idempotencyKeyReused: builtIn(
		"idempotencyKeyReused",
		422,
		"The Idempotency-Key was already used for a different request.",
		"Use a new key for a new request.",
	),
	internalError: builtIn(
		"internalError",
		500,
		"The server failed unexpectedly.",
		"Retry later. If it continues, check the server log.",
	),
	invalidJson: builtIn(
		"invalidJson",
		400,
		"The request body is not valid JSON.",
		"Send a JSON body with content type application/json.",
	),
	methodNotAllowed: builtIn(
		"methodNotAllowed",
		405,
		"The path exists, but not with this method.",
		"Use one of the methods in the Allow header.",
	),
	notFound: builtIn(
		"notFound",
		404,
		"The record does not exist, or you may not see it.",
		"List the records and use one of their ids.",
	),
	payloadTooLarge: builtIn(
		"payloadTooLarge",
		413,
		"The request body is too large.",
		"Send a smaller body.",
	),
	positionExpired: builtIn(
		"positionExpired",
		410,
		"The stream position is no longer kept.",
		"Connect again without Last-Event-ID, then load your data again.",
	),
	preconditionFailed: builtIn(
		"preconditionFailed",
		412,
		"The record changed after you read it.",
		"Read it again, check your change and send the new ETag in If-Match.",
	),
	preconditionRequired: builtIn(
		"preconditionRequired",
		428,
		"This operation needs an If-Match header.",
		"Read the record and send its ETag in If-Match.",
	),
	rateLimited: builtIn(
		"rateLimited",
		429,
		"Too many requests.",
		"Wait for the time in Retry-After, then try again.",
	),
	routeNotFound: builtIn(
		"routeNotFound",
		404,
		"No endpoint matches this path.",
		"Read the OpenAPI document for the available endpoints.",
	),
	stepUpRequired: builtIn(
		"stepUpRequired",
		401,
		"The sign-in is too old for this action.",
		"Sign in again, then repeat the action.",
	),
	unauthorized: builtIn(
		"unauthorized",
		401,
		"The request has no valid credentials.",
		"Send valid credentials.",
	),
	unavailable: builtIn(
		"unavailable",
		503,
		"The service cannot answer now.",
		"Wait for the time in Retry-After, then try again.",
	),
	unsupportedMediaType: builtIn(
		"unsupportedMediaType",
		415,
		"The content type of the body is not accepted.",
		"Send one of the content types listed for the endpoint.",
	),
	validationFailed: builtIn(
		"validationFailed",
		422,
		"The request does not match the contract.",
		"Fix the fields listed in issues.",
	),
};

/** Every built-in code, in both cases. */
export type BuiltInErrorCode =
	| keyof typeof builtInErrors
	| "idempotency_in_progress"
	| "idempotency_key_missing"
	| "idempotency_key_reused"
	| "internal_error"
	| "invalid_json"
	| "method_not_allowed"
	| "not_found"
	| "payload_too_large"
	| "position_expired"
	| "precondition_failed"
	| "precondition_required"
	| "rate_limited"
	| "route_not_found"
	| "step_up_required"
	| "unsupported_media_type"
	| "validation_failed";

const builtInDefinitions: ReadonlySet<ErrorConfig> = new Set(
	Object.values(builtInErrors).map(({ def }) => def),
);

/** A built-in error with its code written as the conventions say. Other errors stay as they are. */
export const applyCodeCase = (
	error: ErrorConfig,
	conventions?: Conventions,
): ErrorConfig => {
	if (
		conventions?.def.codeCase !== "snake_case" ||
		!builtInDefinitions.has(error)
	) {
		return error;
	}

	return { ...error, code: toCodeCase(error.code, "snake_case") };
};

/** Finds a built-in error by its code, in either case. */
export const findBuiltInError = (code: string): ErrorConfig | undefined =>
	Object.values(builtInErrors).find(
		({ def }) =>
			def.code === code || toCodeCase(def.code, "snake_case") === code,
	)?.def;

/** What a single failure adds to its definition. */
export interface ProblemExtra {
	/** Text about this occurrence. Defaults to the description of the error. */
	readonly detail?: string | undefined;
	readonly details?: unknown;
	/** Response headers of the server, such as `retry-after`. Not part of the body. */
	readonly headers?: Readonly<Record<string, string>> | undefined;
	/** Names this one failure. The server makes one. */
	readonly instance?: string | undefined;
	readonly issues?: readonly ValidationIssue[] | undefined;
}

const problemType = (code: string, base: string | undefined): string => {
	if (base === undefined) {
		return `urn:problem:${code}`;
	}

	return /[/#:]$/u.test(base) ? `${base}${code}` : `${base}/${code}`;
};

/** Builds the body of an error response. */
export const createProblem = (
	error: ErrorConfig,
	extra: ProblemExtra = {},
	conventions?: Conventions,
): Problem => {
	const { code, description, resolution, status } = applyCodeCase(
		error,
		conventions,
	);

	return {
		code,
		detail: extra.detail ?? description,
		resolution,
		status,
		title: description,
		type: problemType(code, conventions?.def.errorTypeBase),
		...(extra.details === undefined ? undefined : { details: extra.details }),
		...(extra.instance === undefined
			? undefined
			: { instance: extra.instance }),
		...(extra.issues ? { issues: extra.issues } : undefined),
	};
};

/** Thrown to answer with a declared error, from a handler or from any code it calls. */
export class ContractError extends Error {
	override readonly name = "ContractError";
	readonly definition: ErrorConfig;
	readonly extra: ProblemExtra;

	constructor(definition: ErrorDefinition, extra: ProblemExtra = {}) {
		super(extra.detail ?? definition.def.description);
		this.definition = definition.def;
		this.extra = extra;
	}
}

import { needsCaller } from "./access-rules";
import { type AgentPolicy, listTemplatePointers } from "./agent";
import {
	checkKeys,
	type KeyList,
	type NoUnknownKeys,
	requireField,
	requireMade,
} from "./check-keys";
import type { ErrorDefinition } from "./error";
import type { Operation } from "./operation";
import type { Pagination } from "./pagination";
import type { RequestDefinition } from "./request";
import type { ResponseDefinition } from "./response";
import type { AnySchema, SchemaInput } from "./schema";
import type { Stream } from "./stream";

export type { AgentPolicy } from "./agent";

export type HttpMethod = "DELETE" | "GET" | "PATCH" | "POST" | "PUT";

/** A kind of caller. */
export type ActorType = "agent" | "person" | "service";

/** Why and when an endpoint stops being used. */
export interface Deprecation {
	readonly reason: string;
	/** Id of the endpoint to use instead. */
	readonly replacement: string;
	/** Date, or RFC 3339 time with its zone, from which it is deprecated: `2026-03-01`. */
	readonly since: string;
	/** Date or time from which the endpoint may stop answering. */
	readonly sunset?: string;
}

/** Silences one finding of `openapi check`. */
export interface AllowRule {
	/** Code of the finding. */
	readonly code: string;
	/** Why it is fine here. */
	readonly reason: string;
}

export interface EndpointConfig {
	/**
	 * `public`: nobody needs to be signed in, for example to sign in or to read
	 * the health status. It excludes `scopes`, `actors`, `idempotency` and agents
	 * that write. Omitted, the caller must be signed in.
	 */
	readonly access?: "public";
	/** Who may call it. Everybody when omitted. `agent` must agree with the agent policy. */
	readonly actors?: readonly ActorType[];
	readonly agent: AgentPolicy;
	/** Findings of `openapi check` on this endpoint that are fine. */
	readonly allow?: readonly AllowRule[];
	/** Requires `If-Match`, so a change based on an old version is refused. */
	readonly concurrency?: "if_match";
	/** Reason and replacement, when the endpoint should no longer be used. */
	readonly deprecated?: Deprecation | string;
	readonly description: string;
	readonly errors?: readonly ErrorDefinition[];
	readonly method: HttpMethod;
	/** Whether a repeated request must not act twice, told by `Idempotency-Key`. */
	readonly idempotency?: "optional" | "required";
	/** Long work: the endpoint answers 202 with an operation. */
	readonly operation?: Operation;
	/** How to read a list one page at a time. */
	readonly pagination?: Pagination;
	/** Path inside the group, with parameters in braces: `/{id}/reviews`. */
	readonly path: `/${string}`;
	readonly request?: RequestDefinition;
	readonly responses: Readonly<Record<number, ResponseDefinition>>;
	/** Permissions needed, added to those of the group. */
	readonly scopes?: readonly string[];
	/**
	 * Custom rules of the input that only the server can check, as JSON Pointers
	 * from the part they are in: `/body/title`. With a PHP target, `openapi check`
	 * refuses a custom rule that is not named here.
	 */
	readonly serverRules?: readonly string[];
	/** `preview` endpoints may still change. Defaults to `stable`. */
	readonly stability?: "preview" | "stable";
	/** The endpoint answers with Server-Sent Events. */
	readonly stream?: Stream;
	readonly summary: string;
}

/** One operation of the API. Made with {@link defineEndpoint}. */
export interface Endpoint<Config extends EndpointConfig = EndpointConfig> {
	readonly "~definedBy": "defineEndpoint";
	readonly def: Config;
}

/** The names between braces in a path. */
export type PathParams<Path extends string> =
	Path extends `${string}{${infer Name}}${infer Rest}`
		? Name | PathParams<Rest>
		: never;

type ParamsKeys<Config extends EndpointConfig> =
	Config["request"] extends RequestDefinition<infer Request>
		? Request["params"] extends AnySchema
			? keyof SchemaInput<Request["params"]> & string
			: never
		: never;

/** A compile error whose text is the name of the property that is missing. */
type Refuse<Message extends string> = { readonly [Key in Message]: never };

/** Resolves to `unknown` when path and params agree, or to a readable message. */
type CheckPath<Config extends EndpointConfig> =
	Exclude<
		PathParams<Config["path"]>,
		ParamsKeys<Config>
	> extends infer Missing extends string
		? [Missing] extends [never]
			? Exclude<
					ParamsKeys<Config>,
					PathParams<Config["path"]>
				> extends infer Extra extends string
				? [Extra] extends [never]
					? unknown
					: Refuse<`The path has no parameter {${Extra}}, but the params schema defines it`>
				: never
			: Refuse<`The params schema does not define {${Missing}}`>
		: never;

type AgentKeys<Agent> = Agent extends { readonly expose: false }
	? "expose" | "reason"
	: Agent extends { readonly effect: "read" }
		? "effect" | "expose" | "untrustedContent"
		: "describe" | "effect" | "expose" | "untrustedContent";

/** Unknown keys of an endpoint and of the plain objects inside it. */
type CheckKeys<Config extends EndpointConfig> = NoUnknownKeys<
	Config,
	keyof EndpointConfig
> & {
	readonly agent: NoUnknownKeys<Config["agent"], AgentKeys<Config["agent"]>>;
} & (Config extends { readonly deprecated: object }
		? {
				readonly deprecated: NoUnknownKeys<
					Config["deprecated"],
					keyof Deprecation
				>;
			}
		: unknown) &
	(Config extends { readonly allow: readonly object[] }
		? {
				readonly allow: readonly NoUnknownKeys<
					Config["allow"][number],
					keyof AllowRule
				>[];
			}
		: unknown);

type Exclusive = "operation" | "pagination" | "stream";

type Declared<Config> = {
	[Key in Exclusive]: Key extends keyof Config
		? undefined extends Config[Key]
			? never
			: Key
		: never;
}[Exclusive];

type IsUnion<Value, Whole = Value> = Value extends unknown
	? [Whole] extends [Value]
		? false
		: true
	: never;

/** Resolves to a readable message when two fields that exclude each other are set. */
type CheckExclusive<Config extends EndpointConfig> = [
	Declared<Config>,
] extends [never]
	? unknown
	: IsUnion<Declared<Config>> extends false
		? unknown
		: {
				readonly [Key in Declared<Config>]: "stream, operation and pagination exclude each other";
			};

/** Resolves to a readable message for a stream that asks for an idempotency key. */
type CheckStreamKey<Config extends EndpointConfig> = Config extends {
	readonly idempotency: string;
	readonly stream: Stream;
}
	? { readonly "A stream cannot be idempotent": "its answer does not end" }
	: unknown;

/** Resolves to a readable message when a public endpoint also says who may call it. */
type CheckPublic<Config extends EndpointConfig> = Config extends {
	readonly access: "public";
}
	? Config extends
			| { readonly actors: readonly ActorType[] }
			| { readonly agent: { readonly effect: "propose" | "write" } }
			| { readonly concurrency: string }
			| { readonly idempotency: string }
			| { readonly scopes: readonly string[] }
		? {
				readonly "A public endpoint excludes scopes, actors, idempotency, concurrency and agents that write": "remove `access` or the other field";
			}
		: unknown
	: unknown;

// A time without a zone would mean another moment on each machine.
const DATE_OR_TIME =
	/^(\d{4}-\d{2}-\d{2})(?:$|T[\d:.]+(?:[Zz]|[+-]\d{2}:?\d{2})$)/u;

const readTime = (path: string, name: string, value: string): number => {
	const date = DATE_OR_TIME.exec(value)?.[1];
	const time = date ? Date.parse(value) : Number.NaN;
	// `Date.parse` moves a day that does not exist, such as 30 February, into the next month.
	const day = Date.parse(date ?? "");

	if (
		Number.isNaN(time) ||
		Number.isNaN(day) ||
		!new Date(day).toISOString().startsWith(date ?? "-")
	) {
		throw new Error(
			`Path "${path}": expected ${name} to be a date such as 2026-03-01, or a time with its zone, found "${value}".`,
		);
	}

	return time;
};

const fail = (path: string, message: string): never => {
	throw new Error(`Path "${path}": ${message}`);
};

const checkActors = ({ actors, agent, path }: EndpointConfig): void => {
	if (!actors) {
		return;
	}

	if (actors.length === 0) {
		fail(path, "expected at least one actor, or no `actors` at all.");
	}

	if (actors.includes("agent") !== agent.expose) {
		fail(
			path,
			agent.expose
				? 'agents are exposed, so `actors` must include "agent".'
				: '`actors` includes "agent", but `agent.expose` is false.',
		);
	}
};

const checkFeatures = (config: EndpointConfig): void => {
	const { deprecated, operation, pagination, path, responses, stream } = config;

	if ([operation, pagination, stream].filter(Boolean).length > 1) {
		fail(path, "stream, operation and pagination exclude each other.");
	}

	if (stream && (responses[200] || config.idempotency)) {
		fail(path, "a stream has no declared 200 response and no idempotency.");
	}

	if (operation && responses[202]) {
		fail(path, "an operation adds the 202 response itself.");
	}

	const { actors, agent, concurrency, idempotency, scopes } = config;

	if (
		!needsCaller(config) &&
		(actors ||
			scopes ||
			concurrency ||
			idempotency ||
			(agent.expose && agent.effect !== "read"))
	) {
		fail(
			path,
			"a public endpoint excludes scopes, actors, idempotency, concurrency and agents that write.",
		);
	}

	checkActors(config);

	if (config.agent.expose && config.agent.effect !== "read") {
		listTemplatePointers(config.agent.describe ?? "");
	}

	if (typeof deprecated === "object") {
		const since = readTime(path, "since", deprecated.since);

		// RFC 9745 forbids a sunset before the deprecation.
		if (
			deprecated.sunset !== undefined &&
			readTime(path, "sunset", deprecated.sunset) < since
		) {
			fail(path, "`sunset` must not be before `since`.");
		}
	}
};

const ENDPOINT_KEYS: KeyList<EndpointConfig> = {
	access: true,
	actors: true,
	agent: true,
	allow: true,
	concurrency: true,
	deprecated: true,
	description: true,
	errors: true,
	idempotency: true,
	method: true,
	operation: true,
	pagination: true,
	path: true,
	request: true,
	responses: true,
	scopes: true,
	serverRules: true,
	stability: true,
	stream: true,
	summary: true,
};

const AGENT_KEYS: Readonly<Record<string, Readonly<Record<string, true>>>> = {
	hidden: { expose: true, reason: true },
	read: { effect: true, expose: true, untrustedContent: true },
	write: { describe: true, effect: true, expose: true, untrustedContent: true },
};

const checkParts = (config: EndpointConfig, where: string): void => {
	const { errors, operation, pagination, request, responses, stream } = config;
	requireField(responses, "object", "responses", where);

	for (const [status, response] of Object.entries(responses)) {
		requireMade(response, "defineResponse", `response ${status} of ${where}`);
	}

	for (const [part, maker, name] of [
		[request, "defineRequest", "request"],
		[operation, "defineOperation", "operation"],
		[pagination, "definePagination", "pagination"],
		[stream, "defineStream", "stream"],
	] as const) {
		if (part !== undefined) {
			requireMade(part, maker, `\`${name}\` of ${where}`);
		}
	}

	for (const error of errors ?? []) {
		requireMade(error, "defineError", `every error of ${where}`);
	}
};

const checkEndpointKeys = (config: EndpointConfig): void => {
	const where = `defineEndpoint (path "${config.path}")`;
	const { agent, allow, deprecated, path } = config;
	checkKeys(config, ENDPOINT_KEYS, where);
	requireField(path, "text", "path", where);
	requireField(agent, "object", "agent", where);
	checkParts(config, where);
	const kind = agent.expose
		? agent.effect === "read"
			? "read"
			: "write"
		: "hidden";
	checkKeys(agent, AGENT_KEYS[kind] ?? {}, `\`agent\` of ${where}`);
	checkKeys(
		deprecated,
		{ reason: true, replacement: true, since: true, sunset: true },
		`\`deprecated\` of ${where}`,
	);

	for (const rule of allow ?? []) {
		checkKeys(rule, { code: true, reason: true }, `\`allow\` of ${where}`);
	}
};

const PATH_SEGMENT = /^(?:[^{}]*|\{\w+\})$/u;

/**
 * Defines one endpoint. The parameters in `path` must match the `params` schema.
 *
 * @throws {Error} When a parameter is not a whole segment or its name has other characters
 * than letters, digits and `_`, or when the other fields contradict each other.
 * @example
 * export const getBook = defineEndpoint({
 *   method: "GET",
 *   path: "/{id}",
 *   summary: "Get a book",
 *   description: "Returns a book with its reviews.",
 *   request: defineRequest({ params: z.object({ id: z.string() }) }),
 *   responses: { 200: defineResponse({ description: "The book.", body: bookSchema }) },
 *   agent: { expose: true, effect: "read" },
 * });
 */
export const defineEndpoint = <const Config extends EndpointConfig>(
	config: CheckExclusive<Config> &
		CheckKeys<Config> &
		CheckStreamKey<Config> &
		CheckPublic<Config> &
		CheckPath<Config> &
		Config,
): Endpoint<Config> => {
	checkEndpointKeys(config);

	for (const segment of config.path.split("/")) {
		if (!PATH_SEGMENT.test(segment)) {
			throw new Error(
				`Path "${config.path}": expected a parameter such as {noteId}, alone between slashes, found "${segment}". Use only letters, digits and _ in its name.`,
			);
		}
	}

	checkFeatures(config);

	return { "~definedBy": "defineEndpoint", def: config };
};

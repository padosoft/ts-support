import type {
	Contract,
	EndpointDetails,
	EndpointId,
	JsonSchemaConverters,
} from "../index";

import type { SecuritySchemes } from "./access";
import type { Actor } from "./actor";
import type { Handler } from "./handler";
import type { IdempotencyStore } from "./idempotency";
import type { ActionPolicy, SubjectResolver } from "./policy";
import type { RateLimiter } from "./rate-limit";

/** Shown by the type system when an endpoint has no handler. */
export interface MissingHandlers<Ids> {
	readonly "These endpoints have no handler": Ids;
}

export type CheckHandlers<
	Api extends Contract,
	Handlers extends readonly Handler<string, never>[],
> = [Exclude<EndpointId<Api>, Handlers[number]["id"]>] extends [never]
	? unknown
	: MissingHandlers<Exclude<EndpointId<Api>, Handlers[number]["id"]>>;

export interface AuthorizeArguments<Context> {
	/** Who is calling, when the server has `resolveActor`. */
	readonly actor: Actor | undefined;
	readonly context: Context;
	readonly endpoint: EndpointDetails;
	readonly request: Request;
}

export interface ServerOptions<Context, Env> {
	/**
	 * Lets the server start with neither `resolveActor` nor `authorize`, so that
	 * anyone who reaches it may use every endpoint, `scopes` included. Only for a
	 * server that this computer or a test alone can reach.
	 */
	readonly allowAnyCaller?: boolean;
	/** Throws a `ContractError` when the request may not use the endpoint. */
	readonly authorize?: (
		args: AuthorizeArguments<Context>,
	) => Promise<void> | void;
	/** Path before every endpoint, for example `/api/v1`. */
	readonly basePath?: `/${string}`;
	readonly createContext: (args: {
		readonly endpoint: EndpointDetails;
		readonly env: Env | undefined;
		readonly request: Request;
	}) => Context | Promise<Context>;
	/** Needed for the schemas of libraries without Standard JSON Schema support. */
	readonly converters?: JsonSchemaConverters;
	/** Time between the keep-alive comments of a stream. Defaults to 15 seconds. */
	readonly heartbeatMs?: number;
	/** Needed when an endpoint has `idempotency`. */
	readonly idempotencyStore?: IdempotencyStore;
	/** Largest JSON body. Defaults to 1 MB. */
	readonly maxJsonBytes?: number;
	/**
	 * Receives every unexpected failure. The caller only sees `internalError`,
	 * with the same `instance`, so log both.
	 */
	readonly onError: (
		error: unknown,
		endpoint: EndpointDetails,
		instance: string,
	) => void;
	/** Allows, refuses or holds for approval. Needed when the API has `agentApproval`. */
	readonly policy?: ActionPolicy<Context>;
	readonly rateLimiter?: RateLimiter<Context>;
	/**
	 * Says who is calling. With it, every endpoint that is not `access: "public"`
	 * needs a caller that holds its scopes. Needed for `actors`, `idempotency`
	 * and `agentApproval`, and for `scopes` unless `authorize` checks them.
	 * Without it, no caller is known to be an agent.
	 */
	readonly resolveActor?: (args: {
		readonly context: Context;
		readonly endpoint: EndpointDetails;
		readonly request: Request;
	}) => Actor | Promise<Actor | undefined> | undefined;
	/**
	 * The same as for `createOpenApiDocument`. With a bearer or OAuth scheme, 401
	 * and 403 answers carry `WWW-Authenticate` (RFC 6750).
	 */
	readonly securitySchemes?: SecuritySchemes;
	/** Loads the record a request is about, before the policy and the handler. */
	readonly subjectResolver?: SubjectResolver<Context>;
}

export interface ContractServer<Env> {
	readonly basePath: string;
	readonly endpoints: readonly EndpointDetails[];
	/** Answers any request, including unknown paths. */
	readonly fetch: (request: Request, env?: Env) => Promise<Response>;
	/** Answers a request already matched to an endpoint by another router. */
	readonly handle: (
		endpoint: EndpointDetails,
		request: Request,
		params: Readonly<Record<string, string>>,
		env?: Env,
	) => Promise<Response>;
	/**
	 * Refuses a request that another router matched to no endpoint: 404, or 405
	 * with `Allow`. It never runs an endpoint.
	 */
	readonly unmatched: (request: Request) => Response;
}

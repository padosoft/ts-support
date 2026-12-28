import type { StandardSchemaV1 } from "@standard-schema/spec";

import type { Binary } from "./binary";
import type { EndpointConfig } from "./endpoint";
import type { ErrorDefinition, ProblemOf } from "./error";
import type { Operation, OperationSchema } from "./operation";
import type { Query, RequestConfig, RequestDefinition } from "./request";
import type {
	EndpointId,
	EndpointSource,
	Resolved,
	ResolveEndpoint,
} from "./resolve-types";
import type { ResponseConfig, ResponseDefinition } from "./response";
import type { AnySchema, SchemaInput, SchemaOutput } from "./schema";
import type { Stream, StreamSchema } from "./stream";

type RequestOf<Config extends EndpointConfig> =
	Config["request"] extends RequestDefinition<infer Request>
		? Request
		: Record<never, never>;

type Field<Request, Name extends keyof RequestConfig> = Request extends {
	readonly [Key in Name]: infer Value;
}
	? Value
	: undefined;

type InputOf<Value> =
	Value extends Query<infer Schema>
		? SchemaInput<Schema>
		: Value extends Binary
			? Blob
			: Value extends AnySchema
				? SchemaInput<Value>
				: undefined;

type OutputOf<Value> =
	Value extends Query<infer Schema>
		? SchemaOutput<Schema>
		: Value extends Binary
			? Blob
			: Value extends AnySchema
				? SchemaOutput<Value>
				: undefined;

/** The request as the handler receives it, after validation. */
export interface ParsedRequestInfo<Request> {
	readonly body: OutputOf<Field<Request, "body">>;
	readonly cookies: OutputOf<Field<Request, "cookies">>;
	readonly headers: OutputOf<Field<Request, "headers">>;
	readonly params: OutputOf<Field<Request, "params">>;
	readonly query: OutputOf<Field<Request, "query">>;
}

/** The request as the caller writes it. */
export interface RequestInfo<Request> {
	readonly body: InputOf<Field<Request, "body">>;
	readonly cookies: InputOf<Field<Request, "cookies">>;
	readonly headers: InputOf<Field<Request, "headers">>;
	readonly params: InputOf<Field<Request, "params">>;
	/** The same request after validation. */
	readonly parsed: ParsedRequestInfo<Request>;
	readonly query: InputOf<Field<Request, "query">>;
}

/** One successful response. */
export interface ResponseInfo<Config extends ResponseConfig> {
	readonly body: OutputOf<Config["body"]>;
	readonly cookies: OutputOf<Config["cookies"]>;
	readonly headers: OutputOf<Config["headers"]>;
	/** The body as the handler gives it, before the server validates it. */
	readonly replyBody: InputOf<Config["body"]>;
}

export type ResponseInfoMap<Responses> = {
	readonly [Status in keyof Responses]: Responses[Status] extends ResponseDefinition<
		infer Config
	>
		? ResponseInfo<Config>
		: never;
};

/** One declared error. */
export interface ErrorInfo<Definition extends ErrorDefinition> {
	readonly body: ProblemOf<Definition>;
	readonly status: Definition["def"]["status"];
}

export type ErrorInfoMap<Errors extends ErrorDefinition> = {
	readonly [Definition in Errors as Definition["def"]["code"]]: ErrorInfo<Definition>;
};

/** Schema of the answer of an operation endpoint, or of one that waits for approval. */
type Added202<Config extends EndpointConfig, Approval> =
	| (Config extends {
			readonly operation: Operation<infer Schemas>;
	  }
			? OperationSchema<Schemas>
			: never)
	| (Config["agent"] extends {
			readonly effect: "write";
			readonly expose: true;
	  }
			? Approval
			: never);

type Declared202<Responses> = Responses extends {
	readonly 202: ResponseDefinition<infer Config>;
}
	? Config["body"]
	: never;

type OperationHeaders<Config> = Config extends {
	readonly operation: Operation;
}
	? {
			readonly headers: StandardSchemaV1<{
				readonly location: string;
				readonly "retry-after"?: string;
			}>;
		}
	: unknown;

/** The declared responses, with those that fields of the definition add. */
type ResponsesOf<Config extends EndpointConfig, Approval> = Config extends {
	readonly stream: Stream<infer Events>;
}
	? Config["responses"] & {
			readonly 200: ResponseDefinition<{
				readonly body: StreamSchema<Events>;
				readonly description: string;
			}>;
		}
	: [Added202<Config, Approval>] extends [never]
		? Config["responses"]
		: Omit<Config["responses"], 202> & {
				readonly 202: ResponseDefinition<
					{
						readonly body: Extract<
							Added202<Config, Approval> | Declared202<Config["responses"]>,
							AnySchema | Binary
						>;
						readonly description: string;
					} & OperationHeaders<Config>
				>;
			};

/** Everything about one resolved endpoint. Each property is computed only when read. */
export interface ResolvedEndpointInfo<Endpoint extends Resolved> {
	readonly error: ErrorInfoMap<Endpoint["errors"]>;
	readonly method: Endpoint["config"]["method"];
	readonly path: Endpoint["path"];
	readonly request: RequestInfo<RequestOf<Endpoint["config"]>>;
	readonly response: ResponseInfoMap<
		ResponsesOf<Endpoint["config"], Endpoint["approval"]>
	>;
}

/**
 * Every type of an endpoint, reachable with autocomplete.
 *
 * Give an endpoint alone, or a group or contract with the endpoint's id.
 *
 * @example
 * type Login = EndpointInfo<typeof authEndpoints, "login">;
 * type Body = Login["request"]["body"];
 * type Session = Login["response"][200]["body"];
 * type Failure = Login["error"]["invalidCredentials"]["body"];
 */
export type EndpointInfo<
	Source extends EndpointSource,
	Id extends EndpointId<Source> = EndpointId<Source>,
> = ResolvedEndpointInfo<ResolveEndpoint<Source, Id>>;

type FieldEntry<Name extends string, Value> = [Value] extends [undefined]
	? object
	: [Value] extends [Exclude<Value, undefined>]
		? Record<never, never> extends Value
			? { readonly [Key in Name]?: Value }
			: { readonly [Key in Name]: Value }
		: { readonly [Key in Name]?: Value };

/** The single argument a caller passes: only the parts the endpoint accepts. */
export type EndpointInput<
	Source extends EndpointSource,
	Id extends EndpointId<Source> = EndpointId<Source>,
> = FieldEntry<"body", EndpointInfo<Source, Id>["request"]["body"]> &
	FieldEntry<"cookies", EndpointInfo<Source, Id>["request"]["cookies"]> &
	FieldEntry<"headers", EndpointInfo<Source, Id>["request"]["headers"]> &
	FieldEntry<"params", EndpointInfo<Source, Id>["request"]["params"]> &
	FieldEntry<"query", EndpointInfo<Source, Id>["request"]["query"]>;

/** The body of any successful response. */
export type EndpointOutput<
	Source extends EndpointSource,
	Id extends EndpointId<Source> = EndpointId<Source>,
> = EndpointInfo<Source, Id>["response"][keyof EndpointInfo<
	Source,
	Id
>["response"]] extends {
	readonly body: infer Body;
}
	? Body
	: never;

/** The problem body of any declared error. */
export type EndpointProblem<
	Source extends EndpointSource,
	Id extends EndpointId<Source> = EndpointId<Source>,
> = ProblemOf<ResolveEndpoint<Source, Id>["errors"]>;

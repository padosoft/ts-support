import type {
	ActorType,
	AgentPolicy,
	AnySchema,
	ApprovalFollow,
	Binary,
	Contract,
	Conventions,
	ConventionsConfig,
	Deprecation,
	EndpointDetails,
	EndpointGroup,
	ErrorConfig,
	EventDefinition,
	HttpMethod,
	JsonSchema,
	JsonSchemaConverters,
	PaginationConfig,
	SchemaDirection,
} from "../internal";
import {
	acceptsUndefined,
	collectEvents,
	isBinary,
	isQuery,
	listEndpoints,
	toJsonSchema,
} from "../internal";

/** Version of the shape of {@link ApiModel}. It changes when a reader could misread it. */
export const MODEL_VERSION = 1;

export interface ModelBinary {
	readonly contentTypes: readonly string[];
	readonly kind: "binary";
	readonly maxBytes?: number;
}

export interface ModelJson {
	readonly kind: "json";
	readonly schema: JsonSchema;
}

export interface ModelRequest {
	readonly body?: (ModelJson & { readonly required: boolean }) | ModelBinary;
	readonly cookies?: JsonSchema;
	readonly headers?: JsonSchema;
	readonly params?: JsonSchema;
	readonly query?: {
		/** Parameters that are lists. */
		readonly arrays: readonly string[];
		readonly schema: JsonSchema;
	};
}

export interface ModelExample {
	readonly description?: string;
	readonly name: string;
	readonly value: unknown;
}

export interface ModelResponse {
	/** Left out when the answer has no body. A stream describes its events in `stream`. */
	readonly body?: ModelBinary | ModelJson | { readonly kind: "stream" };
	readonly cookies?: JsonSchema;
	readonly description: string;
	readonly examples?: readonly ModelExample[];
	readonly headers?: JsonSchema;
	readonly status: number;
}

export interface ModelError {
	readonly code: string;
	readonly description: string;
	readonly details?: JsonSchema;
	readonly resolution: string;
	readonly status: number;
}

export interface ModelEndpoint {
	/** Set when anybody may call it, signed in or not. */
	readonly access?: "public";
	readonly actors?: readonly ActorType[];
	readonly agent: AgentPolicy;
	/** Set when its 202 answer can be the proposal of `agentApproval`. */
	readonly approval?: true;
	readonly concurrency?: "if_match";
	/** Reason and replacement, as one text. */
	readonly deprecated?: string;
	readonly deprecation?: Deprecation;
	readonly description: string;
	/** Declared errors and those that come with the fields of the endpoint. */
	readonly errors: readonly ModelError[];
	readonly groupIds: readonly string[];
	readonly id: string;
	readonly idempotency?: "optional" | "required";
	readonly method: HttpMethod;
	readonly name: string;
	readonly operation?: {
		readonly progress?: JsonSchema;
		readonly result: JsonSchema;
	};
	readonly pagination?: PaginationConfig;
	readonly path: string;
	readonly request: ModelRequest;
	/** Every successful answer, those added by the toolkit included, by status. */
	readonly responses: readonly ModelResponse[];
	readonly scopes: readonly string[];
	/**
	 * Pointers into the input, such as `/body/name`, of the custom rules that a
	 * server in another language must implement itself.
	 */
	readonly serverRules?: readonly string[];
	readonly stability: "preview" | "stable";
	readonly stream?: { readonly events: Readonly<Record<string, JsonSchema>> };
	readonly summary: string;
}

export interface ModelGroup {
	readonly description: string;
	readonly groups: readonly ModelGroup[];
	/** Ids of the groups from the outermost to this one. */
	readonly ids: readonly string[];
	readonly title: string;
}

export type ModelConventions = Omit<ConventionsConfig, "pagination"> & {
	readonly pagination?: PaginationConfig;
};

/** Something the API says happened. */
export interface ModelEvent {
	/** What a receiver reads: the `data` after parsing. */
	readonly data: JsonSchema;
	/** What the sender gives as `data`. */
	readonly dataInput: JsonSchema;
	readonly description: string;
	readonly examples?: readonly ModelExample[];
	/** Who says it, as a URI. It may have `{name}` parts. */
	readonly source: string;
	/** Ids of the endpoints whose data this event changes. */
	readonly touches?: readonly string[];
	/** Reverse DNS name without the version. */
	readonly type: string;
	readonly version: number;
	/** The type on the wire, with the version at the end. */
	readonly wireType: string;
}

/** An event the API sends over HTTP. Its definition is in `events`. */
export interface ModelWebhook {
	/** When a receiver gets it. */
	readonly description: string;
	readonly wireType: string;
}

/**
 * A whole API as plain JSON. Endpoints and groups are in the order of the
 * definition, so the same definition always gives the same model.
 */
export interface ApiModel {
	/** The answer of an agent's action that waits for a person. */
	readonly agentApproval?: {
		/** How a client reads a proposal again, when the API says. */
		readonly follow?: ApprovalFollow;
		readonly schema: JsonSchema;
	};
	readonly conventions?: ModelConventions;
	readonly endpoints: readonly ModelEndpoint[];
	/** Events of the API, those of the webhooks included. Left out without any. */
	readonly events?: readonly ModelEvent[];
	readonly groups: readonly ModelGroup[];
	readonly info: {
		readonly description: string;
		readonly title: string;
		readonly version: string;
	};
	readonly modelVersion: typeof MODEL_VERSION;
	readonly scopes: Readonly<Record<string, string>>;
	/** Events sent over HTTP. Left out without any. */
	readonly webhooks?: readonly ModelWebhook[];
}

export interface ModelOptions {
	readonly converters?: JsonSchemaConverters | undefined;
}

type Convert = (schema: AnySchema, direction: SchemaDirection) => JsonSchema;

const converter =
	(converters: JsonSchemaConverters | undefined): Convert =>
	(schema, direction) =>
		toJsonSchema(schema, direction, converters);

const toBinary = ({ def }: Binary): ModelBinary => ({
	contentTypes: def.contentTypes,
	kind: "binary",
	...(def.maxBytes === undefined ? undefined : { maxBytes: def.maxBytes }),
});

const toRequest = (
	{ request }: EndpointDetails,
	convert: Convert,
): ModelRequest => {
	const { body, cookies, headers, params, query } = request;
	const input = (schema: AnySchema) => convert(schema, "input");
	const toBody = () => {
		if (!body) {
			return undefined;
		}

		return isBinary(body)
			? toBinary(body)
			: {
					kind: "json" as const,
					required: !acceptsUndefined(body),
					schema: input(body),
				};
	};
	const parts = {
		params: params ? input(params) : undefined,
		query: query
			? {
					arrays: isQuery(query) ? query.def.arrays : [],
					schema: input(isQuery(query) ? query.def.schema : query),
				}
			: undefined,
		headers: headers ? input(headers) : undefined,
		cookies: cookies ? input(cookies) : undefined,
		body: toBody(),
	};

	return Object.fromEntries(
		Object.entries(parts).filter(([, part]) => part !== undefined),
	);
};

/**
 * What an endpoint accepts, as in the model. Response schemas are not converted,
 * so a check can report a bad one instead of failing here.
 */
export const toModelRequest = (
	endpoint: EndpointDetails,
	converters?: JsonSchemaConverters,
): ModelRequest => toRequest(endpoint, converter(converters));

const toResponses = (
	endpoint: EndpointDetails,
	convert: Convert,
): ModelResponse[] =>
	Object.entries(endpoint.response).map(([key, response]) => {
		const status = Number(key);
		const { body, cookies, description, examples, headers } = response;
		const toBody = (): ModelResponse["body"] => {
			if (!body) {
				return undefined;
			}

			if (isBinary(body)) {
				return toBinary(body);
			}

			return endpoint.stream && status === 200
				? { kind: "stream" }
				: { kind: "json", schema: convert(body, "output") };
		};
		const converted = toBody();

		return {
			status,
			description,
			...(converted ? { body: converted } : undefined),
			...(examples ? { examples: toExamples(examples) } : undefined),
			...(headers ? { headers: convert(headers, "output") } : undefined),
			...(cookies ? { cookies: convert(cookies, "output") } : undefined),
		};
	});

const toExamples = (
	examples: readonly {
		readonly def: {
			readonly description?: string;
			readonly name: string;
			readonly value: unknown;
		};
	}[],
): ModelExample[] =>
	examples.map(({ def }) => ({
		name: def.name,
		...(def.description === undefined
			? undefined
			: { description: def.description }),
		value: def.value,
	}));

const toEvent = (
	{ def, wireType }: EventDefinition,
	convert: Convert,
): ModelEvent => {
	const { data, description, examples, source, touches, type, version } = def;

	return {
		type,
		wireType,
		version,
		description,
		source,
		...(touches ? { touches } : undefined),
		data: convert(data, "output"),
		dataInput: convert(data, "input"),
		...(examples ? { examples: toExamples(examples) } : undefined),
	};
};

const toError = (error: ErrorConfig, convert: Convert): ModelError => {
	const { code, description, details, resolution, status } = error;

	return {
		code,
		status,
		description,
		resolution,
		...(details ? { details: convert(details, "output") } : undefined),
	};
};

/**
 * `serverRules` of every definition by endpoint id, read from the definitions
 * because the runtime details of an endpoint do not carry it.
 */
const listServerRules = (
	groups: readonly EndpointGroup[],
	parents: readonly string[] = [],
): [string, readonly string[]][] =>
	groups.flatMap(({ def }) => {
		const ids = [...parents, def.id];
		const own = Object.entries(def.endpoints).flatMap(
			([name, endpoint]): [string, readonly string[]][] => {
				const rules = endpoint.def.serverRules;
				return rules?.length ? [[[...ids, name].join("."), rules]] : [];
			},
		);
		return [...own, ...listServerRules(def.groups ?? [], ids)];
	});

// What OpenAPI allows as the name of a component.
const COMPONENT_NAME = /^[A-Za-z0-9._-]+$/u;

/** Refuses a schema name that no OpenAPI document can carry. */
const checkNames = (value: unknown, where: string): void => {
	if (typeof value !== "object" || value === null) {
		return;
	}

	for (const [key, inner] of Object.entries(value)) {
		if (key === "$defs" && typeof inner === "object" && inner !== null) {
			const wrong = Object.keys(inner).find(
				(name) => !COMPONENT_NAME.test(name),
			);

			if (wrong !== undefined) {
				throw new Error(
					`Expected a schema name of letters, digits, ".", "-" and "_", found "${wrong}" in ${where}.`,
				);
			}
		}

		checkNames(inner, where);
	}
};

const toEndpoint = (
	endpoint: EndpointDetails,
	convert: Convert,
	serverRules: readonly string[] | undefined,
): ModelEndpoint => {
	const { operation, pagination, stream } = endpoint;
	const optional = {
		access: endpoint.access,
		actors: endpoint.actors,
		approval: endpoint.approval ? true : undefined,
		concurrency: endpoint.concurrency,
		deprecated: endpoint.deprecated,
		deprecation: endpoint.deprecation,
		idempotency: endpoint.idempotency,
		operation: operation
			? {
					result: convert(operation.def.result, "output"),
					...(operation.def.progress
						? { progress: convert(operation.def.progress, "output") }
						: undefined),
				}
			: undefined,
		pagination: pagination?.def,
		serverRules,
		stream: stream
			? {
					events: Object.fromEntries(
						Object.entries(stream.def.events).map(([name, schema]) => [
							name,
							convert(schema, "output"),
						]),
					),
				}
			: undefined,
	};

	const described: ModelEndpoint = {
		id: endpoint.id,
		name: endpoint.name,
		groupIds: endpoint.groupIds,
		method: endpoint.method,
		path: endpoint.path,
		summary: endpoint.summary,
		description: endpoint.description,
		scopes: endpoint.scopes,
		agent: endpoint.agent,
		stability: endpoint.stability,
		...Object.fromEntries(
			Object.entries(optional).filter(([, value]) => value !== undefined),
		),
		// The order of the next three decides the names of shared schemas in the document.
		responses: toResponses(endpoint, convert),
		errors: Object.values(endpoint.error).map((error) =>
			toError(error, convert),
		),
		request: toRequest(endpoint, convert),
	};
	checkNames(described, `"${endpoint.id}"`);

	return described;
};

const toGroup = (
	{ def }: EndpointGroup,
	parents: readonly string[],
): ModelGroup => {
	const ids = [...parents, def.id];

	return {
		ids,
		title: def.title,
		description: def.description,
		groups: (def.groups ?? []).map((group) => toGroup(group, ids)),
	};
};

const toConventions = ({ def }: Conventions): ModelConventions => {
	const { pagination, ...rest } = def;

	return pagination ? { ...rest, pagination: pagination.def } : rest;
};

/**
 * Turns an API definition into plain JSON, which generators in any language can read.
 *
 * @example
 * await writeFile("api.json", JSON.stringify(buildApiModel(api)));
 */
export const buildApiModel = (
	api: Contract,
	{ converters }: ModelOptions = {},
): ApiModel => {
	const {
		agentApproval,
		conventions,
		description,
		groups,
		scopes,
		title,
		version,
	} = api.def;
	const convert = converter(converters);
	const serverRules = new Map(listServerRules(groups));
	const events = collectEvents(api.def.events, api.def.webhooks);
	const webhooks = api.def.webhooks ?? [];

	return {
		modelVersion: MODEL_VERSION,
		info: { title, version, description },
		...(conventions ? { conventions: toConventions(conventions) } : undefined),
		...(agentApproval
			? {
					agentApproval: {
						...(agentApproval.def.follow
							? { follow: agentApproval.def.follow }
							: undefined),
						schema: convert(agentApproval.def.body, "output"),
					},
				}
			: undefined),
		scopes: scopes ?? {},
		groups: groups.map((group) => toGroup(group, [])),
		endpoints: listEndpoints(api).map((endpoint) =>
			toEndpoint(endpoint, convert, serverRules.get(endpoint.id)),
		),
		...(events.length > 0
			? { events: events.map((event) => toEvent(event, convert)) }
			: undefined),
		...(webhooks.length > 0
			? {
					webhooks: webhooks.map(({ def }) => ({
						description: def.description,
						wireType: def.event.wireType,
					})),
				}
			: undefined),
	};
};

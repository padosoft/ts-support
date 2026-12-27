import type {
	AnySchema,
	Contract,
	EndpointDetails,
	JsonSchema,
	JsonSchemaConverters,
} from "../internal";
import {
	acceptsUndefined,
	isBinary,
	isQuery,
	listEndpoints,
	resolveReference,
	shareDefinitions,
	toJsonSchema,
} from "../internal";

/** An endpoint offered to agents as a tool. */
export interface AgentTool {
	readonly description: string;
	readonly effect: "propose" | "read" | "write";
	readonly endpoint: EndpointDetails;
	readonly inputSchema: JsonSchema;
	readonly name: string;
	readonly untrustedContent: boolean;
}

const EFFECT_NOTES = {
	propose: "Creates a proposal that the person must confirm.",
	read: "Read only.",
	write: "Changes data.",
} as const;

/** Joins params, query and body into one input, keeping their names so nothing can clash. */
const buildInputSchema = (
	endpoint: EndpointDetails,
	converters: JsonSchemaConverters | undefined,
): JsonSchema => {
	const { body, params, query } = endpoint.request;
	const parts: [string, AnySchema][] = [];
	if (params) {
		parts.push(["params", params]);
	}
	if (query) {
		parts.push(["query", isQuery(query) ? query.def.schema : query]);
	}
	if (body && !isBinary(body)) {
		parts.push(["body", body]);
	}
	const definitions: JsonSchema = {};
	const properties: JsonSchema = {};
	const required: string[] = [];
	for (const [name, schema] of parts) {
		const converted = toJsonSchema(schema, "input", converters);
		const { required: fields } = resolveReference(converted);
		properties[name] = shareDefinitions(name, converted, definitions);
		if (
			name === "body"
				? !acceptsUndefined(schema)
				: Array.isArray(fields) && fields.length > 0
		) {
			required.push(name);
		}
	}
	// Headers the endpoint needs, as inputs an agent can fill in.
	if (endpoint.idempotency) {
		properties["idempotency_key"] = {
			description:
				"A new unique value, such as a UUID, for each new action. Send the same value when you retry this one.",
			maxLength: 255,
			minLength: 1,
			type: "string",
		};
		if (endpoint.idempotency === "required") {
			required.push("idempotency_key");
		}
	}
	if (endpoint.concurrency) {
		properties["if_match"] = {
			description:
				"The ETag of the version you read. If the record changed, the call fails: read it again.",
			type: "string",
		};
		required.push("if_match");
	}
	const result: JsonSchema = {
		additionalProperties: false,
		properties,
		required,
		type: "object",
	};
	return Object.keys(definitions).length > 0
		? { ...result, $defs: definitions }
		: result;
};

/**
 * Lists the endpoints that agents may use, as tools.
 *
 * @throws {Error} When an exposed endpoint uses files or streams, which tools cannot carry.
 */
export const listAgentTools = (
	contract: Contract,
	converters?: JsonSchemaConverters,
): readonly AgentTool[] =>
	listEndpoints(contract).flatMap((endpoint) => {
		const { agent, id, request, response } = endpoint;
		if (!agent.expose) {
			return [];
		}
		if (endpoint.stream) {
			throw new Error(
				`Expected "${id}" to answer once to be exposed to agents, found a stream.`,
			);
		}
		const bodies = [
			request.body,
			...Object.values(response).map(({ body }) => body),
		];
		if (bodies.some((body) => body && isBinary(body))) {
			throw new Error(
				`Expected "${id}" to use JSON to be exposed to agents, found a file.`,
			);
		}
		return [
			{
				description: [
					`${endpoint.summary}. ${endpoint.description} ${EFFECT_NOTES[agent.effect]}`,
					...(endpoint.approval
						? [
								"It may answer with a proposal that a person must approve: then nothing has changed yet.",
							]
						: []),
					...(endpoint.operation
						? ["It starts long work and answers with an operation."]
						: []),
					...(endpoint.deprecated
						? [`Deprecated: ${endpoint.deprecated}`]
						: []),
				].join(" "),
				effect: agent.effect,
				endpoint,
				inputSchema: buildInputSchema(endpoint, converters),
				name: id.replaceAll(".", "_"),
				untrustedContent: agent.untrustedContent ?? false,
			},
		];
	});

import { needsCaller } from "../access-rules";
import { checkKeys, type KeyList } from "../check-keys";
import type {
	Contract,
	ErrorConfig,
	JsonSchema,
	JsonSchemaConverters,
} from "../internal";
import {
	builtInErrors,
	paginationFields,
	resolveReference,
	toCodeCase,
} from "../internal";
import type {
	ApiModel,
	ModelBinary,
	ModelEndpoint,
	ModelError,
	ModelJson,
} from "../model/model";
import { buildApiModel } from "../model/model";

import { hoistDefinitions } from "./hoist-definitions";

export interface OpenApiOptions {
	readonly converters?: JsonSchemaConverters;
	/** OpenAPI security schemes by name. */
	readonly securitySchemes?: Readonly<Record<string, JsonSchema>>;
	readonly servers?: readonly {
		readonly description?: string;
		readonly url: string;
	}[];
}

/** An OpenAPI 3.1 document. */
export interface OpenApiDocument {
	readonly components: JsonSchema;
	readonly info: {
		readonly description: string;
		readonly title: string;
		readonly version: string;
	};
	readonly openapi: "3.1.1";
	readonly paths: Readonly<
		Record<string, Readonly<Record<string, JsonSchema>>>
	>;
	readonly security?: readonly JsonSchema[];
	readonly servers?: OpenApiOptions["servers"];
	readonly tags: readonly {
		readonly description: string;
		readonly name: string;
	}[];
	/** Requests this API sends, by the type of their event. */
	readonly webhooks?: Readonly<
		Record<string, Readonly<Record<string, JsonSchema>>>
	>;
}

const OPTION_KEYS: KeyList<OpenApiOptions> = {
	converters: true,
	securitySchemes: true,
	servers: true,
};

/**
 * Listed when no `securitySchemes` are given, so that a protected endpoint does
 * not look open. It names no way of signing in that the API did not state.
 */
const UNSTATED_SCHEMES: Readonly<Record<string, JsonSchema>> = {
	signIn: {
		description:
			"The caller must be signed in. This document does not say how.",
		in: "header",
		name: "Authorization",
		type: "apiKey",
	},
};

const IDEMPOTENCY_DRAFT = "draft-ietf-httpapi-idempotency-key-header-09";

/** Errors the server gives on its own, without those the endpoint declares itself. */
const listServerErrors = (
	{ errors, request: { body } }: ModelEndpoint,
	{ conventions }: ApiModel,
): ModelError[] => {
	const found: ErrorConfig[] = [
		builtInErrors.validationFailed.def,
		builtInErrors.internalError.def,
	];
	if (body) {
		found.push(builtInErrors.unsupportedMediaType.def);
	}
	if (body?.kind === "json") {
		found.push(builtInErrors.invalidJson.def);
	}
	if (body && !(body.kind === "binary" && body.maxBytes === undefined)) {
		found.push(builtInErrors.payloadTooLarge.def);
	}
	const declared = new Set(errors.map(({ code }) => code));
	return found
		.map(({ code, description, resolution, status }) => ({
			code: toCodeCase(code, conventions?.codeCase),
			description,
			resolution,
			status,
		}))
		.filter(({ code }) => !declared.has(code));
};

const PROBLEM_SCHEMA: JsonSchema = {
	description: "Error body, following RFC 9457.",
	properties: {
		code: { description: "Stable identifier to branch on.", type: "string" },
		detail: { description: "What happened this time.", type: "string" },
		details: { description: "Extra data, described by each error." },
		issues: {
			description: "Every field that does not match the contract.",
			items: {
				properties: { message: { type: "string" }, path: { type: "string" } },
				required: ["message", "path"],
				type: "object",
			},
			type: "array",
		},
		resolution: { description: "What the caller can do.", type: "string" },
		status: { type: "integer" },
		title: { type: "string" },
		type: { type: "string" },
	},
	required: ["code", "detail", "resolution", "status", "title", "type"],
	type: "object",
};

/** The error body of an API with conventions, which also names each failure and field. */
const FULL_PROBLEM_SCHEMA: JsonSchema = {
	...PROBLEM_SCHEMA,
	properties: {
		// SAFETY: the object above defines `properties` as an object.
		...(PROBLEM_SCHEMA["properties"] as JsonSchema),
		instance: {
			description: "Names this one failure. Send it to support.",
			format: "uri",
			type: "string",
		},
		issues: {
			description: "Every field that does not match the contract.",
			items: {
				properties: {
					code: { type: "string" },
					message: { type: "string" },
					path: { type: "string" },
					pointer: { format: "json-pointer", type: "string" },
				},
				required: ["message", "path", "pointer"],
				type: "object",
			},
			type: "array",
		},
	},
};

const header = (description: string, type = "string"): JsonSchema => ({
	description,
	schema: { type },
});

/** Response headers that the fields of an endpoint add. */
const describeHeaders = (
	endpoint: ModelEndpoint,
	status: number,
): JsonSchema => {
	const headers: JsonSchema = {};
	const isSuccess = status < 300;
	if (endpoint.concurrency && isSuccess && endpoint.method !== "DELETE") {
		headers["ETag"] = header("Version of the record, for If-Match.");
	}
	if (endpoint.approval && status === 202) {
		headers["Location"] = header(
			endpoint.operation
				? "Where the operation, or the proposal that waits for approval, can be read."
				: "Where the proposal that waits for approval can be read.",
		);
	}
	if (endpoint.operation && status === 202) {
		headers["Location"] ??= header("Where the operation can be read.");
		headers["Retry-After"] = header(
			"Seconds to wait before reading it.",
			"integer",
		);
	}
	if (endpoint.pagination && status === 200) {
		const { style } = paginationFields(endpoint.pagination);
		if (style === "cursor") {
			headers["Link"] = header('Address of the next page, with rel="next".');
		}
	}
	if (endpoint.deprecation) {
		headers["Deprecation"] = header("When it was deprecated (RFC 9745).");
		if (endpoint.deprecation.sunset) {
			headers["Sunset"] = header("When it may stop answering (RFC 8594).");
		}
	}
	return headers;
};

/** The declared headers of a response, and one line for its cookies. */
const describeDeclaredHeaders = (
	headers: JsonSchema | undefined,
	cookies: JsonSchema | undefined,
): JsonSchema => {
	const found: JsonSchema = {};
	if (headers) {
		const resolved = resolveReference(headers);
		for (const [name, property] of readProperties(resolved)) {
			const { description, ...schema } = property;
			found[name] = {
				required: isRequired(resolved, name),
				schema,
				...(description ? { description } : undefined),
			};
		}
	}
	if (cookies) {
		const names = readProperties(resolveReference(cookies)).map(
			([name]) => name,
		);
		found["Set-Cookie"] = header(`Sets the cookies: ${names.join(", ")}.`);
	}
	return found;
};

/** Request headers that the fields of an endpoint add. */
const describeFeatureParameters = (endpoint: ModelEndpoint): JsonSchema[] => {
	const parameters: JsonSchema[] = [];
	if (endpoint.idempotency) {
		parameters.push({
			description: `A new unique key for each action, the same one when retrying (${IDEMPOTENCY_DRAFT}).`,
			in: "header",
			name: "Idempotency-Key",
			required: endpoint.idempotency === "required",
			schema: { type: "string" },
		});
	}
	if (endpoint.concurrency) {
		parameters.push({
			description: "ETag of the version you read.",
			in: "header",
			name: "If-Match",
			required: true,
			schema: { type: "string" },
		});
	}
	if (endpoint.stream) {
		parameters.push({
			description: "Id of the last event received, to resume after it.",
			in: "header",
			name: "Last-Event-ID",
			required: false,
			schema: { type: "string" },
		});
	}
	return parameters;
};

/** Facts of an endpoint that OpenAPI has no field for. */
const describeExtensions = (endpoint: ModelEndpoint): JsonSchema => {
	const { agent } = endpoint;
	const describe =
		agent.expose && agent.effect !== "read" ? agent.describe : undefined;
	return {
		...(endpoint.actors ? { "x-actors": endpoint.actors } : undefined),
		...(describe ? { "x-agent-describe": describe } : undefined),
		...(endpoint.idempotency
			? {
					"x-idempotency": {
						draft: IDEMPOTENCY_DRAFT,
						mode: endpoint.idempotency,
					},
				}
			: undefined),
		...(endpoint.stability === "preview"
			? { "x-stability": "preview" }
			: undefined),
		...(endpoint.deprecation
			? { "x-deprecation": endpoint.deprecation }
			: undefined),
	};
};

const readProperties = (schema: JsonSchema): [string, JsonSchema][] => {
	const { properties } = schema;
	// SAFETY: JSON Schema defines `properties` as an object of schemas.
	return Object.entries((properties ?? {}) as Record<string, JsonSchema>);
};

const isRequired = (schema: JsonSchema, name: string): boolean =>
	Array.isArray(schema["required"]) && schema["required"].includes(name);

const isModel = (source: ApiModel | Contract): source is ApiModel =>
	"modelVersion" in source;

const requiredHeader = (name: string, description: string): JsonSchema => ({
	description,
	in: "header",
	name,
	required: true,
	schema: { type: "string" },
});

const WEBHOOK_ANSWERS: JsonSchema = {
	204: { description: "Received. A repeated delivery is answered the same." },
	401: { description: "The signature is not accepted. Retried for 24 hours." },
	410: { description: "Stop sending: the address is disabled." },
	413: { description: "The body is too large." },
	422: { description: "The event does not match its schema." },
};

/** The `webhooks` of OpenAPI 3.1: one signed `POST` for each, in structured mode. */
const describeWebhooks = (
	{ events = [], webhooks }: ApiModel,
	hoist: (schema: JsonSchema, direction: "output") => JsonSchema,
): Record<string, Record<string, JsonSchema>> | undefined => {
	if (!webhooks?.length) {
		return undefined;
	}
	const text = { type: "string" };
	const known = new Map(events.map((event) => [event.wireType, event]));

	return Object.fromEntries(
		webhooks.map(({ description, wireType }) => {
			const event = known.get(wireType);

			if (!event) {
				throw new Error(
					`Expected the event "${wireType}" of a webhook in \`events\` of the model.`,
				);
			}
			const { data, examples, source, touches } = event;
			const properties: JsonSchema = {
				causationid: text,
				correlationid: text,
				data: hoist(data, "output"),
				datacontenttype: text,
				dataschema: { format: "uri", type: "string" },
				hopcount: { maximum: 8, minimum: 0, type: "integer" },
				id: text,
				source: {
					description: `Such as ${source}.`,
					format: "uri-reference",
					type: "string",
				},
				specversion: { const: "1.0" },
				subject: text,
				time: { format: "date-time", type: "string" },
				type: { const: wireType },
			};
			const content: JsonSchema = {
				schema: {
					properties,
					required: ["data", "id", "source", "specversion", "type"],
					type: "object",
				},
				...(examples
					? {
							examples: Object.fromEntries(
								examples.map((example) => [
									example.name,
									{
										summary: example.description ?? example.name,
										value: {
											specversion: "1.0",
											id: "0199f3a2-8f1c-7cc1-b0a4-2f8f6d1f7a10",
											source: source.replaceAll(/[{}]/gu, ""),
											type: wireType,
											data: example.value,
										},
									},
								]),
							),
						}
					: undefined),
			};

			return [
				wireType,
				{
					post: {
						description: `${description}\n\n${event.description}\n\nSigned with RFC 9421 over an RFC 9530 digest. Delivered at least once and possibly out of order.`,
						parameters: [
							requiredHeader(
								"Content-Digest",
								"Digest of the body (RFC 9530).",
							),
							requiredHeader(
								"Signature-Input",
								'What is signed (RFC 9421), with tag "padosoft-webhook".',
							),
							requiredHeader("Signature", "The signature (RFC 9421)."),
						],
						requestBody: {
							content: { "application/cloudevents+json": content },
							required: true,
						},
						responses: WEBHOOK_ANSWERS,
						summary: event.description,
						...(touches ? { "x-touches": touches } : undefined),
					},
				},
			];
		}),
	);
};

/**
 * Builds the OpenAPI document of an API, from its definition or its model.
 *
 * @example
 * createOpenApiDocument(apiContract, { servers: [{ url: "/api/v1" }] })
 */
export const createOpenApiDocument = (
	source: ApiModel | Contract,
	options: OpenApiOptions = {},
): OpenApiDocument => {
	checkKeys(options, OPTION_KEYS, "the options of createOpenApiDocument");
	const { converters = {}, securitySchemes, servers } = options;

	for (const server of servers ?? []) {
		checkKeys(
			server,
			{ description: true, url: true },
			"`servers` of createOpenApiDocument",
		);
	}
	const model = isModel(source)
		? source
		: buildApiModel(source, { converters });
	const schemas: Record<string, JsonSchema> = {
		Problem: model.conventions ? FULL_PROBLEM_SCHEMA : PROBLEM_SCHEMA,
	};
	const hoist = (schema: JsonSchema, direction: "input" | "output") =>
		hoistDefinitions(schema, direction, schemas);

	const describeContent = (
		body: ModelBinary | ModelJson,
		direction: "input" | "output",
	): JsonSchema =>
		body.kind === "binary"
			? Object.fromEntries(body.contentTypes.map((type) => [type, {}]))
			: { "application/json": { schema: hoist(body.schema, direction) } };

	const describeParameters = (
		endpointId: string,
		location: "cookie" | "header" | "path" | "query",
		schema: JsonSchema | undefined,
	): JsonSchema[] => {
		if (!schema) {
			return [];
		}
		const converted = hoist(resolveReference(schema), "input");
		if (!converted["properties"]) {
			throw new Error(
				`Expected the ${location} schema of "${endpointId}" to be an object with named fields, found ${JSON.stringify(converted)}. Use one object, with optional fields in place of a union.`,
			);
		}
		return readProperties(converted).map(([name, property]) => {
			const { description, ...rest } = property;
			return {
				in: location,
				name,
				required: location === "path" || isRequired(converted, name),
				schema: rest,
				...(description ? { description } : undefined),
			};
		});
	};

	/** The fields that tell the errors of one status apart. */
	const describeProblems = (errors: readonly ModelError[]): JsonSchema => {
		if (errors.every(({ details }) => !details)) {
			return { properties: { code: { enum: errors.map(({ code }) => code) } } };
		}
		const variants = errors.map(({ code, details }) => ({
			properties: {
				code: { enum: [code] },
				...(details ? { details: hoist(details, "output") } : undefined),
			},
		}));
		const [only] = variants;
		return only && variants.length === 1 ? only : { anyOf: variants };
	};

	const describeStream = (
		events: Readonly<Record<string, JsonSchema>>,
	): JsonSchema => ({
		"text/event-stream": {
			schema: { type: "string" },
			"x-events": Object.fromEntries(
				Object.entries(events).map(([name, schema]) => [
					name,
					hoist(schema, "output"),
				]),
			),
		},
	});

	const describeResponses = (endpoint: ModelEndpoint): JsonSchema => {
		const responses: JsonSchema = {};
		for (const response of endpoint.responses) {
			const { body, description, examples, status } = response;
			let content: JsonSchema | undefined;
			if (body?.kind === "stream") {
				content = describeStream(endpoint.stream?.events ?? {});
			} else if (body) {
				content = describeContent(body, "output");
			}
			const json = content?.["application/json"];
			if (typeof json === "object" && json !== null && examples) {
				Object.assign(json, {
					examples: Object.fromEntries(
						examples.map((example) => [
							example.name,
							{
								summary: example.description ?? example.name,
								value: example.value,
							},
						]),
					),
				});
			}
			const added = describeHeaders(endpoint, status);
			// A header the toolkit sets itself keeps the text that says why.
			const names = new Set(
				Object.keys(added).map((name) => name.toLowerCase()),
			);
			const declared = describeDeclaredHeaders(
				response.headers && hoist(response.headers, "output"),
				response.cookies && hoist(response.cookies, "output"),
			);
			const headers = {
				...Object.fromEntries(
					Object.entries(declared).filter(
						([name]) => !names.has(name.toLowerCase()),
					),
				),
				...added,
			};
			responses[status] = {
				description,
				...(content ? { content } : undefined),
				...(Object.keys(headers).length > 0 ? { headers } : undefined),
			};
		}
		const byStatus = Map.groupBy(
			[...endpoint.errors, ...listServerErrors(endpoint, model)],
			({ status }) => status,
		);
		for (const [status, errors] of byStatus) {
			responses[status] = {
				content: {
					"application/problem+json": {
						schema: {
							allOf: [
								{ $ref: "#/components/schemas/Problem" },
								describeProblems(errors),
							],
						},
					},
				},
				description: errors
					.map(
						({ code, description, resolution }) =>
							`\`${code}\`: ${description} ${resolution}`,
					)
					.join("\n\n"),
			};
		}
		return responses;
	};

	const describeRequestBody = (
		endpoint: ModelEndpoint,
	): JsonSchema | undefined => {
		const { body } = endpoint.request;
		if (!body) {
			return undefined;
		}
		const content = describeContent(body, "input");
		// RFC 7396: a PATCH of an API with conventions may say that it is a merge patch.
		if (
			endpoint.method === "PATCH" &&
			model.conventions &&
			body.kind === "json"
		) {
			content["application/merge-patch+json"] = content["application/json"];
		}
		return { content, required: body.kind === "binary" || body.required };
	};

	const describeOperation = (endpoint: ModelEndpoint): JsonSchema => {
		const { cookies, headers, params, query } = endpoint.request;
		const operation: JsonSchema = {
			description: endpoint.description,
			operationId: endpoint.id,
			responses: describeResponses(endpoint),
			summary: endpoint.summary,
			tags: [endpoint.groupIds[0]],
			...(endpoint.pagination
				? { "x-pagination": endpoint.pagination }
				: undefined),
			...describeExtensions(endpoint),
		};
		const parameters = [
			...describeParameters(endpoint.id, "path", params),
			...describeParameters(endpoint.id, "query", query?.schema),
			...describeParameters(endpoint.id, "header", headers),
			...describeParameters(endpoint.id, "cookie", cookies),
		];
		const declared = new Set(
			parameters.map((parameter) => String(parameter["name"]).toLowerCase()),
		);
		parameters.push(
			...describeFeatureParameters(endpoint).filter(
				(parameter) => !declared.has(String(parameter["name"]).toLowerCase()),
			),
		);
		if (parameters.length > 0) {
			operation["parameters"] = parameters;
		}
		const requestBody = describeRequestBody(endpoint);
		if (requestBody) {
			operation["requestBody"] = requestBody;
		}
		if (endpoint.deprecated) {
			operation["deprecated"] = true;
			operation["description"] =
				`${endpoint.description}\n\n**Deprecated:** ${endpoint.deprecated}`;
		}
		// An empty list says that the endpoint is open to everybody.
		operation["security"] = needsCaller(endpoint)
			? Object.keys(securitySchemes ?? UNSTATED_SCHEMES).map((name) => ({
					[name]: endpoint.scopes,
				}))
			: [];
		return operation;
	};

	const paths: Record<string, Record<string, JsonSchema>> = {};
	for (const endpoint of model.endpoints) {
		const operations = paths[endpoint.path] ?? {};
		operations[endpoint.method.toLowerCase()] = describeOperation(endpoint);
		paths[endpoint.path] = operations;
	}

	const webhooks = describeWebhooks(model, hoist);

	const { description, title, version } = model.info;
	return {
		...(webhooks ? { webhooks } : undefined),
		components: {
			schemas,
			...(securitySchemes
				? { securitySchemes }
				: model.endpoints.some(needsCaller)
					? { securitySchemes: UNSTATED_SCHEMES }
					: undefined),
		},
		info: { description, title, version },
		openapi: "3.1.1",
		paths,
		...(servers ? { servers } : undefined),
		tags: model.groups.map((group) => ({
			description: group.description,
			name: group.ids[0] ?? "",
		})),
	};
};

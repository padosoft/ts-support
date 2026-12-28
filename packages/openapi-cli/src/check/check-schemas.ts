import type { AnySchema, JsonSchema } from "@padosoft/openapi";
import {
	isBinary,
	listTemplatePointers,
	toJsonSchema,
} from "@padosoft/openapi/internal";

import type { Finding } from "../findings";
import { isRecord, type JsonRecord, toList, toRecord } from "../json";
import { hasPointer, walkSchema } from "../walk-schema";
import type { EndpointContext } from "./context";

/** The JSON schema of each part of the input that has one. */
export const listRequestSchemas = ({
	request,
}: EndpointContext): readonly (readonly [string, JsonSchema])[] => {
	const { body, cookies, headers, params, query } = request;
	const parts: [string, JsonSchema | undefined][] = [
		["params", params],
		["query", query?.schema],
		["headers", headers],
		["cookies", cookies],
		["body", body?.kind === "json" ? body.schema : undefined],
	];
	return parts.filter(
		(part): part is [string, JsonSchema] => part[1] !== undefined,
	);
};

/**
 * The JSON schema of everything the definition answers with. A schema that is
 * not plain JSON is left out: another rule reports it.
 */
export const listAnswerSchemas = ({
	config: { converters },
	endpoint,
}: EndpointContext): readonly (readonly [string, JsonSchema])[] => {
	const found: [string, AnySchema][] = [];
	for (const [status, { body }] of Object.entries(endpoint.declaredResponse)) {
		if (body && !isBinary(body)) {
			found.push([`response ${status}`, body]);
		}
	}
	const { operation, stream } = endpoint;
	if (operation) {
		found.push(["result", operation.def.result]);
	}
	for (const [name, schema] of Object.entries(stream?.def.events ?? {})) {
		found.push([`event ${name}`, schema]);
	}
	return found.flatMap(([name, schema]) => {
		try {
			return [[name, toJsonSchema(schema, "output", converters)] as const];
		} catch {
			return [];
		}
	});
};

const dotted = (part: string, path: readonly string[]): string =>
	path.reduce(
		(text, name) => (name === "[]" ? `${text}[]` : `${text}.${name}`),
		part,
	);

const lastName = (path: readonly string[]): string[] => {
	const name = path.findLast((segment) => segment !== "[]" && segment !== "*");
	return name ? [name] : [];
};

const FIXED_FORMATS = new Set([
	"date",
	"date-time",
	"ipv4",
	"ipv6",
	"time",
	"uuid",
]);

const limitOf = (
	schema: JsonRecord,
): "missing_array_limit" | "missing_text_limit" | undefined => {
	const {
		const: constant,
		enum: options,
		format,
		maxItems,
		maxLength,
		type,
	} = schema;
	const types = Array.isArray(type) ? type : [type];
	if (types.includes("array")) {
		return maxItems === undefined && !Array.isArray(schema["prefixItems"])
			? "missing_array_limit"
			: undefined;
	}
	const fixed =
		constant !== undefined ||
		options !== undefined ||
		(typeof format === "string" && FIXED_FORMATS.has(format));
	return types.includes("string") && maxLength === undefined && !fixed
		? "missing_text_limit"
		: undefined;
};

const checkRequestLimits = (context: EndpointContext): Finding[] => {
	const findings = new Map<string, Finding>();
	for (const [part, root] of listRequestSchemas(context)) {
		// The server limits headers and cookies itself.
		if (part === "headers" || part === "cookies") {
			continue;
		}
		for (const { path, schema } of walkSchema(root)) {
			const code = limitOf(schema);
			if (code) {
				const name = dotted(part, path);
				const isText = code === "missing_text_limit";
				findings.set(
					`${code} ${name}`,
					context.report({
						code,
						fix: `Add .max(n) with the largest ${isText ? "length" : "number of items"} you accept.`,
						keys: lastName(path),
						message: `The ${isText ? "text" : "list"} ${name} has no limit.`,
					}),
				);
			}
		}
	}
	return [...findings.values()];
};

const propertiesOf = (schema: JsonRecord): [string, unknown][] => {
	const [root] = walkSchema(schema);
	return Object.entries(toRecord(root?.schema["properties"]));
};

const checkListLimits = (context: EndpointContext): Finding[] => {
	const { endpoint, report, request } = context;
	const { method, pagination, stream } = endpoint;
	if (pagination) {
		const config = pagination.def;
		const name = "style" in config ? config.request.limit : config.limit;
		const property = toRecord(
			Object.fromEntries(propertiesOf(request.query?.schema ?? {}))[name],
		);
		const limited =
			("limits" in config && config.limits !== undefined) ||
			property["maximum"] !== undefined ||
			property["exclusiveMaximum"] !== undefined;
		return limited
			? []
			: [
					report({
						code: "missing_page_limit",
						fix: "Add .max(n) to the limit in the query, or `limits` to definePagination.",
						keys: [name, "pagination"],
						message: `The query field "${name}" has no largest page.`,
					}),
				];
	}
	if (method !== "GET" || stream) {
		return [];
	}
	return listAnswerSchemas(context)
		.filter(([part]) => part === "response 200")
		.flatMap(([, schema]) => {
			const [root] = walkSchema(schema);
			const fields: [string, unknown][] = [
				["", root?.schema],
				...propertiesOf(schema),
			];
			return fields
				.filter(([, field]) => {
					const { maxItems, type } = toRecord(field);
					return type === "array" && maxItems === undefined;
				})
				.map(([name]) =>
					report({
						code: "unbounded_list",
						fix: "Add `pagination`, or .max(n) to the list.",
						keys: name ? [name] : ["responses"],
						message: `The answer${name ? ` field "${name}"` : ""} is a list without pages or a limit.`,
					}),
				);
		});
};

const checkDescribe = (context: EndpointContext): Finding[] => {
	const { endpoint, report } = context;
	const { agent } = endpoint;
	if (!agent.expose || agent.effect === "read") {
		return [];
	}
	const template = agent.describe?.trim();
	if (!template) {
		return agent.effect === "write"
			? [
					report({
						code: "missing_agent_describe",
						fix: 'Add `describe` to `agent`: one plain sentence, for example "Delete the note {/params/id}".',
						keys: ["agent"],
						message:
							"Agents may write here, but nothing tells the person who approves what happens.",
					}),
				]
			: [];
	}
	const parts = new Map(listRequestSchemas(context));
	return listTemplatePointers(template)
		.filter((pointer) => {
			const [part = "", ...rest] = pointer
				.slice(1)
				.split("/")
				.map((name) => name.replaceAll("~1", "/").replaceAll("~0", "~"));
			const schema = parts.get(part);
			return !(schema && hasPointer(schema, rest));
		})
		.map((pointer) =>
			report({
				code: "unknown_describe_pointer",
				fix: "Point at a field of the input, or remove the braces.",
				keys: ["describe"],
				message: `\`describe\` points at {${pointer}}, which the input does not have.`,
			}),
		);
};

const checkAnswers = (context: EndpointContext): Finding[] => {
	const { endpoint, report } = context;
	const findings = new Map<string, Finding>();
	const { agent } = endpoint;
	for (const [part, root] of listAnswerSchemas(context)) {
		for (const { path, schema } of walkSchema(root)) {
			const name = dotted(part, path);
			if (toList(schema["enum"]).length > 1 && !schema["x-open-enum"]) {
				findings.set(
					`enum ${name}`,
					report({
						code: "closed_enum_response",
						fix: "Use openEnum([...]) so that a new value does not break callers.",
						keys: lastName(path),
						message: `The answer field ${name} is a closed list of values.`,
						severity: "warning",
					}),
				);
			}
			if (schema["x-untrusted"] && agent.expose && !agent.untrustedContent) {
				findings.set(
					"untrusted",
					report({
						code: "unmarked_outside_text",
						fix: "Add `untrustedContent: true` to `agent`.",
						keys: ["agent"],
						message: `The answer field ${name} holds text written by others, and agents are not told.`,
					}),
				);
			}
		}
	}
	return [...findings.values()];
};

/** Lists the property names of every object in a schema, with their dotted paths. */
export const listFieldNames = (
	part: string,
	root: unknown,
): readonly (readonly [string, string])[] =>
	isRecord(root)
		? walkSchema(root).flatMap(({ path, schema }) =>
				Object.keys(toRecord(schema["properties"])).map(
					(name) => [name, dotted(part, [...path, name])] as const,
				),
			)
		: [];

/** Checks limits, `describe` pointers, fixed lists and marked texts. */
export const checkSchemas = (context: EndpointContext): Finding[] => [
	...checkRequestLimits(context),
	...checkListLimits(context),
	...checkDescribe(context),
	...checkAnswers(context),
];

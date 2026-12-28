import type { ApiModel } from "@padosoft/openapi/model";

import type { DiffCode } from "../src/index";

type Json = Record<string, unknown>;

/** What one endpoint of a case looks like, before or after. */
export interface Shape {
	readonly body?: Json;
	/** Changes to the endpoint itself. */
	readonly endpoint?: Json;
	/** Changes to the rest of the model. */
	readonly model?: Json;
	readonly params?: Json;
	readonly query?: Json;
	readonly responseBody?: Json;
}

export interface Case {
	readonly after: Shape;
	readonly before: Shape;
	/** Codes of the errors, sorted and without repeats. */
	readonly errors?: readonly string[];
	readonly name: string;
	readonly warnings?: readonly string[];
}

const object = (properties: Json, required: readonly string[] = []): Json => ({
	properties,
	required,
	type: "object",
});

const text = { type: "string" };
const integer = { type: "integer" };
const nullable = (schema: Json): Json => ({
	anyOf: [schema, { type: "null" }],
});
const choice = (...values: string[]): Json => ({
	enum: values,
	type: "string",
});
const open = (...values: string[]): Json => ({
	type: "string",
	"x-open-enum": values,
});

const event = (data: Json, version = 1): Json => ({
	data,
	dataInput: data,
	description: "x",
	source: "urn:x",
	type: "com.example.saved",
	version,
	wireType: `com.example.saved.v${version}`,
});
const hook = { description: "x", wireType: "com.example.saved.v1" };
/** The events of the model, with a field `a` in their data. */
const events = (...list: Json[]): Shape => ({ model: { events: list } });
const saved = (schema: Json, required = true): Shape =>
	events(event(object({ a: schema }, required ? ["a"] : [])));

/** A field `a` in the request body. */
const sent = (schema: Json, required = true): Shape => ({
	body: object({ a: schema }, required ? ["a"] : []),
});
/** A field `a` in the answer. */
const answered = (schema: Json, required = true): Shape => ({
	responseBody: object({ a: schema }, required ? ["a"] : []),
});
const endpoint = (changes: Json): Shape => ({ endpoint: changes });

const both = (
	name: string,
	make: (schema: Json) => Shape,
	before: Json,
	after: Json,
	errors: readonly DiffCode[] = [],
	warnings: readonly DiffCode[] = [],
): Case => ({
	after: make(after),
	before: make(before),
	errors,
	name,
	warnings,
});

const pair = (
	name: string,
	before: Shape,
	after: Shape,
	errors: readonly DiffCode[] = [],
	warnings: readonly DiffCode[] = [],
): Case => ({ after, before, errors, name, warnings });

const bare = object({});
const withB = object({ b: text });
const needsB = object({ b: text }, ["b"]);

const cursorPage = {
	request: { cursor: "cursor", limit: "limit" },
	response: { items: "items", next: "next" },
	style: "cursor",
};
const follow = {
	approved: "approved",
	operation: "operation_url",
	pending: "pending",
	status: "status",
};

export const CASES: readonly Case[] = [
	// The rows of the table, in both directions.
	pair("request: add an optional field", { body: bare }, { body: withB }),
	pair(
		"answer: add an optional field",
		{ responseBody: bare },
		{ responseBody: withB },
	),
	pair("request: add a required field", { body: bare }, { body: needsB }, [
		"field_added_required",
	]),
	pair(
		"answer: add a required field",
		{ responseBody: bare },
		{ responseBody: needsB },
	),
	pair("request: remove a field", { body: withB }, { body: bare }, [
		"field_removed",
	]),
	pair(
		"answer: remove a field",
		{ responseBody: withB },
		{ responseBody: bare },
		["field_removed"],
	),
	pair(
		"request: rename a field",
		{ body: withB },
		{ body: object({ c: text }) },
		["field_removed"],
	),
	pair(
		"answer: rename a field",
		{ responseBody: withB },
		{ responseBody: object({ c: text }) },
		["field_removed"],
	),
	both("request: make nullable", sent, text, nullable(text)),
	both("answer: make nullable", answered, text, nullable(text), [
		"field_made_nullable",
	]),
	both("request: stop taking null", sent, nullable(text), text, [
		"field_no_longer_nullable",
	]),
	both(
		"answer: stop sending null",
		answered,
		{ type: ["string", "null"] },
		text,
	),
	pair("request: make optional", sent(text), sent(text, false)),
	pair("answer: make optional", answered(text), answered(text, false), [
		"field_made_optional",
	]),
	pair("request: make required", sent(text, false), sent(text), [
		"field_made_required",
	]),
	pair("answer: make required", answered(text, false), answered(text)),
	both(
		"request: tighten a length",
		sent,
		{ ...text, maxLength: 9 },
		{ ...text, maxLength: 5 },
		["limit_tightened"],
	),
	both(
		"answer: tighten a length",
		answered,
		{ ...text, maxLength: 9 },
		{ ...text, maxLength: 5 },
	),
	both(
		"request: loosen a length",
		sent,
		{ ...text, maxLength: 5 },
		{ ...text, maxLength: 9 },
	),
	both(
		"answer: loosen a length",
		answered,
		{ ...text, maxLength: 5 },
		{ ...text, maxLength: 9 },
		[],
		["limit_loosened"],
	),
	both(
		"request: add a smallest value",
		sent,
		integer,
		{ ...integer, minimum: 1 },
		["limit_tightened"],
	),
	both(
		"request: make a bound exclusive",
		sent,
		{ ...integer, maximum: 5 },
		{ ...integer, exclusiveMaximum: 5 },
		["limit_tightened"],
	),
	both("request: add a pattern", sent, text, { ...text, pattern: "^a" }, [
		"limit_tightened",
	]),
	both(
		"answer: drop a pattern",
		answered,
		{ ...text, pattern: "^a" },
		text,
		[],
		["limit_loosened"],
	),
	both(
		"request: change a pattern",
		sent,
		{ ...text, pattern: "^a" },
		{ ...text, pattern: "^b" },
		["cannot_compare"],
	),
	both(
		"answer: change a format",
		answered,
		{ ...text, format: "date" },
		{ ...text, format: "email" },
		["cannot_compare"],
	),
	both("request: add an enum value", sent, choice("a"), choice("a", "b")),
	both(
		"answer: add a value to a closed enum",
		answered,
		choice("a"),
		choice("a", "b"),
		["enum_value_added"],
	),
	both(
		"answer: add a value to an open enum",
		answered,
		open("a"),
		open("a", "b"),
	),
	both("request: remove an enum value", sent, choice("a", "b"), choice("a"), [
		"enum_value_removed",
	]),
	both("answer: remove an enum value", answered, choice("a", "b"), choice("a")),
	both("request: limit a text to values", sent, text, choice("a"), [
		"enum_value_removed",
	]),
	both("answer: open a closed enum", answered, choice("a"), open("a"), [
		"enum_value_added",
	]),
	both("request: close an open enum", sent, open("a"), choice("a"), [
		"enum_value_removed",
	]),
	both(
		"answer: literals written as a union",
		answered,
		{ anyOf: [{ const: "a" }, { const: "b" }] },
		{ enum: ["a", "b"] },
	),

	// Types, nesting, arrays, unions and references.
	both("request: integer to number", sent, integer, { type: "number" }),
	both("answer: integer to number", answered, integer, { type: "number" }, [
		"type_changed",
	]),
	both("request: number to integer", sent, { type: "number" }, integer, [
		"type_changed",
	]),
	both("answer: string to integer", answered, text, integer, ["type_changed"]),
	both("request: any to string", sent, {}, text, ["type_changed"]),
	both("answer: string to any", answered, text, {}, ["type_changed"]),
	both(
		"request: nested required field",
		sent,
		object({ b: bare }),
		object({ b: needsB }),
		["field_added_required"],
	),
	both(
		"answer: nested removed field",
		answered,
		object({ b: withB }),
		object({ b: bare }),
		["field_removed"],
	),
	both(
		"request: item of a list",
		sent,
		{ items: text, type: "array" },
		{ items: { ...text, maxLength: 3 }, type: "array" },
		["limit_tightened"],
	),
	both(
		"answer: item of a list",
		answered,
		{ items: choice("a"), type: "array" },
		{ items: choice("a", "b"), type: "array" },
		["enum_value_added"],
	),
	both(
		"request: fewer items",
		sent,
		{ items: text, type: "array" },
		{ items: text, maxItems: 2, type: "array" },
		["limit_tightened"],
	),
	both("request: a wider union", sent, text, { anyOf: [text, integer] }),
	both("answer: a wider union", answered, text, { anyOf: [text, integer] }, [
		"variant_added",
	]),
	both("request: a narrower union", sent, { oneOf: [text, integer] }, text, [
		"variant_removed",
	]),
	both("answer: a narrower union", answered, { oneOf: [text, integer] }, text),
	both(
		"request: a union told apart by a field",
		sent,
		{
			oneOf: [
				object({ kind: { const: "a" } }),
				object({ kind: { const: "b" } }),
			],
		},
		{
			oneOf: [
				object({ kind: { const: "a" } }),
				object({ kind: { const: "b" }, n: integer }, ["n"]),
			],
		},
		["field_added_required"],
	),
	both(
		"request: alternatives that cannot be told apart",
		sent,
		{ anyOf: [object({ x: text }), object({ y: text })] },
		{ anyOf: [object({ x: integer }), object({ y: integer })] },
		["cannot_compare"],
	),
	both(
		"request: combined rules",
		sent,
		text,
		{ allOf: [text, { maxLength: 1 }] },
		["cannot_compare"],
	),
	both(
		"answer: an unknown keyword",
		answered,
		text,
		{ ...text, not: { const: "a" } },
		["cannot_compare"],
	),
	both(
		"request: record values",
		sent,
		{ additionalProperties: text, type: "object" },
		{ additionalProperties: integer, type: "object" },
		["type_changed"],
	),
	pair(
		"request: refuse other fields",
		{ body: bare },
		{ body: { ...bare, additionalProperties: false } },
		["limit_tightened"],
	),
	pair(
		"request: the same field behind a reference",
		{ body: object({ a: text }) },
		{ body: { ...object({ a: { $ref: "#/$defs/A" } }), $defs: { A: text } } },
	),
	pair(
		"answer: a change behind a reference",
		{ responseBody: { $defs: { A: withB }, $ref: "#/$defs/A" } },
		{ responseBody: { $defs: { A: bare }, $ref: "#/$defs/A" } },
		["field_removed"],
	),
	pair(
		"answer: a schema that contains itself",
		{
			responseBody: {
				$defs: { N: object({ next: { $ref: "#/$defs/N" }, v: text }) },
				$ref: "#/$defs/N",
			},
		},
		{
			responseBody: {
				$defs: { N: object({ next: { $ref: "#/$defs/N" }, v: integer }) },
				$ref: "#/$defs/N",
			},
		},
		["type_changed"],
	),
	pair(
		"request: only descriptions change",
		sent(text),
		sent({ ...text, description: "New." }),
	),
	pair(
		"request: a field called description is removed",
		{ body: object({ description: text }) },
		{ body: bare },
		["field_removed"],
	),

	// Parameters, headers and bodies.
	pair(
		"new required query parameter",
		{},
		{ query: object({ q: text }, ["q"]) },
		["field_added_required"],
	),
	pair("query parameter removed", { query: object({ q: text }) }, {}, [
		"field_removed",
	]),
	pair(
		"path parameter renamed",
		{ params: object({ id: text }, ["id"]) },
		{ params: object({ key: text }, ["key"]) },
		["field_added_required", "field_removed"],
	),
	pair(
		"request header required, whatever its case",
		endpoint({ request: { headers: object({ "X-Trace": text }) } }),
		endpoint({
			request: { headers: object({ "x-trace": text }, ["x-trace"]) },
		}),
		["field_made_required"],
	),
	pair(
		"answer header removed",
		endpoint({
			responses: [
				{
					description: "x",
					headers: object({ etag: text }, ["etag"]),
					status: 200,
				},
			],
		}),
		endpoint({ responses: [{ description: "x", status: 200 }] }),
		["field_removed"],
	),
	pair(
		"request takes fewer content types",
		endpoint({
			request: { body: { contentTypes: ["a/a", "b/b"], kind: "binary" } },
		}),
		endpoint({
			request: { body: { contentTypes: ["a/a"], kind: "binary", maxBytes: 9 } },
		}),
		["content_type_removed", "limit_tightened"],
	),
	pair(
		"answer sends another content type",
		endpoint({
			responses: [
				{
					body: { contentTypes: ["a/a"], kind: "binary" },
					description: "x",
					status: 200,
				},
			],
		}),
		endpoint({
			responses: [
				{
					body: { contentTypes: ["a/a", "b/b"], kind: "binary" },
					description: "x",
					status: 200,
				},
			],
		}),
		["content_type_added"],
	),
	pair("request body required", {}, { body: bare, endpoint: {} }, [
		"body_added_required",
	]),
	pair("request body removed", { body: bare }, {}, ["body_removed"]),
	pair(
		"request body becomes a file",
		{ body: bare },
		endpoint({ request: { body: { contentTypes: ["a/a"], kind: "binary" } } }),
		["body_kind_changed"],
	),
	pair(
		"answer body removed",
		endpoint({}),
		endpoint({ responses: [{ description: "x", status: 200 }] }),
		["body_removed"],
	),
	pair(
		"another success status",
		endpoint({ responses: [{ description: "x", status: 200 }] }),
		endpoint({ responses: [{ description: "x", status: 201 }] }),
		["response_status_added", "response_status_removed"],
	),

	// Errors, access and behaviour.
	pair(
		"new error code",
		{},
		endpoint({ errors: [{ code: "gone", status: 410 }] }),
	),
	pair(
		"error code removed",
		endpoint({ errors: [{ code: "gone", status: 410 }] }),
		{},
		[],
		["error_code_removed"],
	),
	pair(
		"error status changed",
		endpoint({ errors: [{ code: "gone", status: 410 }] }),
		endpoint({ errors: [{ code: "gone", status: 404 }] }),
		["error_status_changed"],
	),
	pair("endpoint removed", {}, { model: { endpoints: [] } }, [
		"endpoint_removed",
	]),
	pair("endpoint renamed", {}, endpoint({ id: "notes.read" }), [
		"endpoint_renamed",
	]),
	pair("method changed", {}, endpoint({ method: "PUT" }), ["method_changed"]),
	pair("path changed", {}, endpoint({ path: "/memos" }), ["path_changed"]),
	pair("new scope", {}, endpoint({ scopes: ["admin"] }), ["scope_added"]),
	pair("scope dropped", endpoint({ scopes: ["admin"] }), {}),
	pair("actor removed", {}, endpoint({ actors: ["person"] }), [
		"actor_removed",
	]),
	pair("agents refused", {}, endpoint({ agent: { expose: false } }), [
		"agent_access_removed",
	]),
	pair(
		"agent effect from read to write",
		{},
		endpoint({ agent: { effect: "write", expose: true } }),
		[],
		["agent_effect_widened"],
	),
	pair(
		"write endpoint shown to agents",
		endpoint({ agent: { expose: false } }),
		endpoint({ agent: { effect: "write", expose: true } }),
		[],
		["agent_exposed"],
	),
	pair("idempotency required", {}, endpoint({ idempotency: "required" }), [
		"idempotency_required",
	]),
	pair("idempotency optional", {}, endpoint({ idempotency: "optional" })),
	pair("idempotency removed", endpoint({ idempotency: "optional" }), {}, [
		"idempotency_removed",
	]),
	pair("concurrency added", {}, endpoint({ concurrency: "if_match" }), [
		"concurrency_added",
	]),
	pair("concurrency removed", endpoint({ concurrency: "if_match" }), {}, [
		"concurrency_removed",
	]),
	pair(
		"sunset moved earlier",
		endpoint({ deprecation: { sunset: "2030-06-01" } }),
		endpoint({ deprecation: { sunset: "2030-01-01" } }),
		["sunset_moved_earlier"],
	),
	pair(
		"stable becomes preview",
		{},
		endpoint({ stability: "preview" }),
		[],
		["stability_lowered"],
	),
	pair(
		"smaller largest page",
		endpoint({ pagination: { limits: { default: 1, max: 100 } } }),
		endpoint({ pagination: { limits: { default: 1, max: 50 } } }),
		["limit_tightened"],
	),
	pair(
		"stream events",
		endpoint({
			stream: { events: { done: text, tick: object({ n: integer }, ["n"]) } },
		}),
		endpoint({ stream: { events: { more: text, tick: object({}) } } }),
		["field_removed", "stream_event_removed"],
		["stream_event_added"],
	),
	pair(
		"codes change case",
		{},
		{ model: { conventions: { codeCase: "snake_case" } } },
		["code_case_changed"],
	),
	pair(
		"unknown fields refused",
		{},
		{ model: { conventions: { unknownFields: "reject" } } },
		["unknown_fields_rejected"],
	),

	// Who may call.
	pair(
		"endpoint becomes public",
		endpoint({
			errors: [
				{
					code: "unauthorized",
					description: "x",
					resolution: "x",
					status: 401,
				},
				{ code: "forbidden", description: "x", resolution: "x", status: 403 },
			],
		}),
		endpoint({ access: "public" }),
		[],
		["access_opened"],
	),
	pair(
		"endpoint stops being public",
		endpoint({ access: "public" }),
		endpoint({
			errors: [
				{
					code: "unauthorized",
					description: "x",
					resolution: "x",
					status: 401,
				},
				{ code: "forbidden", description: "x", resolution: "x", status: 403 },
			],
		}),
		["access_closed"],
	),
	pair(
		"401 and 403 newly listed",
		endpoint({}),
		endpoint({
			errors: [
				{
					code: "unauthorized",
					description: "x",
					resolution: "x",
					status: 401,
				},
				{ code: "forbidden", description: "x", resolution: "x", status: 403 },
			],
		}),
	),

	// Events: a receiver reads them like an answer.
	pair("event field removed", saved(text), events(event(object({}))), [
		"field_removed",
	]),
	pair("event field changed type", saved(text), saved(integer), [
		"type_changed",
	]),
	pair("event field made optional", saved(text), saved(text, false), [
		"field_made_optional",
	]),
	pair("event field made nullable", saved(text), saved(nullable(text)), [
		"field_made_nullable",
	]),
	pair(
		"optional field added to an event",
		events(event(object({}))),
		saved(text, false),
	),
	pair(
		"event object opened",
		events(event({ ...object({}), additionalProperties: false })),
		events(event(object({}))),
	),
	pair("event limit loosened", saved({ ...text, maxLength: 1 }), saved(text), [
		"limit_loosened",
	]),
	pair("event limit tightened", saved(text), saved({ ...text, maxLength: 1 }), [
		"limit_tightened",
	]),
	pair(
		"required field added to an event",
		events(event(object({}))),
		saved(text),
		["field_added_required"],
	),
	pair("event field made required", saved(text, false), saved(text), [
		"field_made_required",
	]),
	pair(
		"value added to an open list of an event",
		saved({ type: "string", "x-open-enum": ["a"] }),
		saved({ type: "string", "x-open-enum": ["a", "b"] }),
	),
	pair(
		"value added to a closed list of an event",
		saved(choice("a")),
		saved(choice("a", "b")),
		["enum_value_added"],
	),
	pair(
		"descriptions and examples of an event changed",
		saved({ ...text, description: "old", examples: ["a"] }),
		saved({ ...text, description: "new", examples: ["b"] }),
	),
	pair(
		"event source changed",
		events(event(object({}))),
		events({ ...event(object({})), source: "urn:y" }),
		["event_source_changed"],
	),
	pair("event removed", saved(text), events(), ["event_removed"]),
	pair(
		"event version replaced",
		saved(text),
		events(event(object({ a: text }, ["a"]), 2)),
		["event_removed"],
	),
	pair(
		"event version added beside the old one",
		saved(text),
		events(
			event(object({ a: text }, ["a"])),
			event(object({ a: integer }, ["a"]), 2),
		),
	),
	pair(
		"webhook removed",
		{ model: { events: [event(object({}))], webhooks: [hook] } },
		events(event(object({}))),
		["webhook_removed"],
	),

	// A closed list that becomes a string with rules keeps only what they pass.
	pair(
		"request: fixed values became a shorter string",
		sent(choice("abcdef", "g")),
		sent({ type: "string", maxLength: 2 }),
		["enum_value_removed"],
	),
	pair(
		"request: fixed values became a string with another pattern",
		sent(choice("a-b")),
		sent({ type: "string", pattern: "^[0-9]+$" }),
		["enum_value_removed"],
	),
	pair(
		"request: fixed values became a number with a smaller range",
		sent({ type: "integer", enum: [1, 50] }),
		sent({ type: "integer", maximum: 10 }),
		["enum_value_removed"],
	),
	pair(
		"request: fixed values became a string with a format",
		sent(choice("a@example.com")),
		sent({ type: "string", format: "email" }),
		["cannot_compare"],
	),
	pair(
		"request: fixed values became a string whose rules they pass",
		sent(choice("ab", "cd")),
		sent({ type: "string", maxLength: 2, pattern: "^[a-z]+$" }),
	),

	// What a request means when something is left out.
	pair(
		"request: default changed",
		sent({ type: "boolean", default: true }, false),
		sent({ type: "boolean", default: false }, false),
		[],
		["default_changed"],
	),
	pair(
		"request: default of a nullable field changed",
		sent({ ...nullable(text), default: "a" }, false),
		sent({ ...nullable(text), default: "b" }, false),
		[],
		["default_changed"],
	),
	pair(
		"response: default changed",
		answered({ type: "boolean", default: true }),
		answered({ type: "boolean", default: false }),
	),

	// Paging, rules of the server, agents and the whole API.
	pair("pagination removed", endpoint({ pagination: cursorPage }), {}, [
		"pagination_removed",
	]),
	pair(
		"pagination reads another field",
		endpoint({ pagination: cursorPage }),
		endpoint({
			pagination: { ...cursorPage, response: { items: "rows", next: "next" } },
		}),
		["pagination_changed"],
	),
	pair(
		"pagination default page is smaller",
		endpoint({
			pagination: { ...cursorPage, limits: { default: 100, max: 100 } },
		}),
		endpoint({
			pagination: { ...cursorPage, limits: { default: 1, max: 100 } },
		}),
		[],
		["default_changed"],
	),
	pair(
		"pagination largest page is smaller",
		endpoint({
			pagination: { ...cursorPage, limits: { default: 10, max: 100 } },
		}),
		endpoint({
			pagination: { ...cursorPage, limits: { default: 10, max: 50 } },
		}),
		["limit_tightened"],
	),
	pair("server rule added", {}, endpoint({ serverRules: ["/body/n"] }), [
		"server_rule_added",
	]),
	pair(
		"agent effect from propose to write",
		endpoint({ agent: { effect: "propose", expose: true } }),
		endpoint({ agent: { effect: "write", expose: true } }),
		[],
		["agent_effect_widened"],
	),
	pair(
		"outside text no longer marked",
		endpoint({
			agent: { effect: "read", expose: true, untrustedContent: true },
		}),
		endpoint({ agent: { effect: "read", expose: true } }),
		[],
		["untrusted_content_unmarked"],
	),
	pair(
		"operation removed",
		endpoint({ operation: { result: object({}) } }),
		{},
		["operation_removed"],
	),
	pair(
		"error type base changed",
		{ model: { conventions: { errorTypeBase: "https://a.example/" } } },
		{ model: { conventions: { errorTypeBase: "https://b.example/" } } },
		["error_type_base_changed"],
	),
	pair(
		"approval can no longer be followed",
		{ model: { agentApproval: { follow, schema: object({}) } } },
		{ model: { agentApproval: { schema: object({}) } } },
		["approval_follow_changed"],
	),
	pair(
		"a date as version does not allow a break",
		{
			body: withB,
			model: { info: { description: "x", title: "x", version: "2026-03-01" } },
		},
		{
			body: bare,
			model: { info: { description: "x", title: "x", version: "2027-01-05" } },
		},
		["field_removed"],
	),
	// When a break is allowed.
	pair(
		"new major version",
		{ body: withB },
		{
			body: bare,
			model: { info: { description: "x", title: "x", version: "2.0.0" } },
		},
		[],
		["field_removed"],
	),
	pair(
		"preview endpoint",
		{ body: withB, endpoint: { stability: "preview" } },
		{ body: bare, endpoint: { stability: "preview" } },
		[],
		["field_removed"],
	),
	pair(
		"removed after its sunset",
		endpoint({ deprecation: { sunset: "2026-01-01" } }),
		{ model: { endpoints: [] } },
		[],
		["endpoint_removed"],
	),
	pair(
		"removed before its sunset",
		endpoint({ deprecation: { sunset: "2030-01-01" } }),
		{ model: { endpoints: [] } },
		["endpoint_removed"],
	),
];

/** A model with one endpoint, changed as the case says. */
export const toModel = ({
	body,
	endpoint,
	model,
	params,
	query,
	responseBody,
}: Shape): ApiModel => {
	const base = {
		agent: { effect: "read", expose: true },
		description: "x",
		errors: [],
		groupIds: ["notes"],
		id: "notes.get",
		method: "POST",
		name: "get",
		path: "/notes",
		request: {
			...(params ? { params } : undefined),
			...(query ? { query: { arrays: [], schema: query } } : undefined),
			...(body
				? { body: { kind: "json", required: true, schema: body } }
				: undefined),
		},
		responses: [
			{
				body: {
					kind: "json",
					schema: responseBody ?? { properties: {}, type: "object" },
				},
				description: "x",
				status: 200,
			},
		],
		scopes: [],
		stability: "stable",
		summary: "x",
		...endpoint,
	};
	const whole = {
		endpoints: [base],
		groups: [],
		info: { description: "x", title: "x", version: "1.0.0" },
		modelVersion: 1,
		scopes: {},
		...model,
	};
	// SAFETY: a hand-written model with the fields that the comparison reads.
	return whole as unknown as ApiModel;
};

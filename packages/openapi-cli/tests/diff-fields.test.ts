import { expect, test } from "bun:test";
import path from "node:path";

import { compareModels } from "../src/index";
import { type Shape, toModel } from "./diff-cases";

/**
 * Every field of the model is compared, shown here by a change that `diff`
 * must see, or is named with the reason why it does not matter.
 */
type Entry = string | readonly [Shape, Shape];

const of = (endpoint: Record<string, unknown>): Shape => ({ endpoint });
const model = (changes: Record<string, unknown>): Shape => ({ model: changes });
const change = (
	before: Record<string, unknown>,
	after: Record<string, unknown>,
): Entry => [of(before), of(after)];

const text = { type: "string" };
const object = { properties: { a: text }, type: "object" };
const json = { kind: "json", schema: object };
const binary = { contentTypes: ["image/png"], kind: "binary", maxBytes: 9 };
const request = (changes: Record<string, unknown>) => of({ request: changes });
const answer = (changes: Record<string, unknown>) =>
	of({
		responses: [{ body: json, description: "x", status: 200, ...changes }],
	});
const failure = {
	code: "gone",
	description: "x",
	details: object,
	resolution: "x",
	status: 409,
};
const failing = (changes: Record<string, unknown>) =>
	of({ errors: [{ ...failure, ...changes }] });
const cursor = {
	limits: { default: 10, max: 20 },
	request: { cursor: "cursor", limit: "limit" },
	response: { items: "items", next: "next" },
	style: "cursor",
};
const flat = {
	items: "items",
	limit: "limit",
	offset: "offset",
	total: "total",
};
const paged = (before: unknown, after: unknown): Entry =>
	change({ pagination: before }, { pagination: after });
const agent = (
	before: Record<string, unknown>,
	after: Record<string, unknown>,
): Entry => change({ agent: before }, { agent: after });
const read = { effect: "read", expose: true };
const event = {
	data: object,
	dataInput: object,
	description: "x",
	source: "urn:x",
	type: "com.example.saved",
	version: 1,
	wireType: "com.example.saved.v1",
};
const follow = {
	approved: "approved",
	operation: "operation_url",
	pending: "pending",
	status: "status",
};
const approval = (name: string): Entry => [
	model({ agentApproval: { follow, schema: object } }),
	model({
		agentApproval: { follow: { ...follow, [name]: "x" }, schema: object },
	}),
];

const WORDS = "words for readers; no caller or server acts on them";
const PLACE =
	"only says where generated code puts the call, which a client build sees";
const CHECKS =
	"read by `check` and by generators; the schemas carry the effect";
const SCHEMA = "its effect is in the answers and schemas, which are compared";

const FIELDS: Readonly<Record<string, Entry>> = {
	"AgentPolicy.describe": WORDS,
	"AgentPolicy.effect": agent(read, { effect: "write", expose: true }),
	"AgentPolicy.expose": agent(read, { expose: false }),
	"AgentPolicy.reason": WORDS,
	"AgentPolicy.untrustedContent": agent(
		{ ...read, untrustedContent: true },
		read,
	),
	"ApiModel.agentApproval": approval("status"),
	"ApiModel.agentApproval.follow": approval("pending"),
	"ApiModel.agentApproval.schema":
		"the body of the 202 answers, compared there",
	"ApiModel.conventions": [
		model({}),
		model({ conventions: { unknownFields: "reject" } }),
	],
	"ApiModel.endpoints": [model({}), model({ endpoints: [] })],
	"ApiModel.events": [model({ events: [event] }), model({})],
	"ApiModel.groups": PLACE,
	"ApiModel.info": "see info.version",
	"ApiModel.info.description": WORDS,
	"ApiModel.info.title": WORDS,
	"ApiModel.info.version":
		"not a change by itself: a new major version turns errors into warnings",
	"ApiModel.modelVersion": "the shape of the file, which its reader checks",
	"ApiModel.scopes": "descriptions; what each endpoint needs is compared",
	"ApiModel.webhooks": [
		model({
			events: [event],
			webhooks: [{ description: "x", wireType: event.wireType }],
		}),
		model({ events: [event] }),
	],
	"ApprovalFollow.approved": approval("approved"),
	"ApprovalFollow.operation": approval("operation"),
	"ApprovalFollow.pending": approval("pending"),
	"ApprovalFollow.status": approval("status"),
	"ConventionsConfig.codeCase": [
		model({}),
		model({ conventions: { codeCase: "snake_case" } }),
	],
	"ConventionsConfig.errorTypeBase": [
		model({}),
		model({ conventions: { errorTypeBase: "https://a.example/" } }),
	],
	"ConventionsConfig.fieldCase": CHECKS,
	"ConventionsConfig.pagination": CHECKS,
	"ConventionsConfig.scopes": CHECKS,
	"ConventionsConfig.unknownFields": [
		model({}),
		model({ conventions: { unknownFields: "reject" } }),
	],
	"CursorPaginationConfig.limits": paged(cursor, {
		...cursor,
		limits: { default: 10, max: 15 },
	}),
	"CursorPaginationConfig.request": paged(cursor, {
		...cursor,
		request: { cursor: "after", limit: "limit" },
	}),
	"CursorPaginationConfig.response": paged(cursor, {
		...cursor,
		response: { items: "rows", next: "next" },
	}),
	"CursorPaginationConfig.style": paged(cursor, flat),
	"Deprecation.reason": WORDS,
	"Deprecation.replacement": WORDS,
	"Deprecation.since": WORDS,
	"Deprecation.sunset": change(
		{ deprecation: { sunset: "2030-01-01" } },
		{ deprecation: { sunset: "2029-01-01" } },
	),
	"FlatPaginationConfig.items": paged(flat, { ...flat, items: "rows" }),
	"FlatPaginationConfig.limit": paged(flat, { ...flat, limit: "take" }),
	"FlatPaginationConfig.offset": paged(flat, { ...flat, offset: "skip" }),
	"FlatPaginationConfig.total": paged(flat, { ...flat, total: "count" }),
	"ModelBinary.contentTypes": [
		request({ body: binary }),
		request({ body: { ...binary, contentTypes: ["image/jpeg"] } }),
	],
	"ModelBinary.kind": [request({ body: binary }), request({ body: json })],
	"ModelBinary.maxBytes": [
		request({ body: binary }),
		request({ body: { ...binary, maxBytes: 5 } }),
	],
	"ModelEndpoint.access": change({}, { access: "public" }),
	"ModelEndpoint.actors": change({}, { actors: ["person"] }),
	"ModelEndpoint.agent": agent(read, { expose: false }),
	"ModelEndpoint.approval": SCHEMA,
	"ModelEndpoint.concurrency": change({}, { concurrency: "if_match" }),
	"ModelEndpoint.deprecated": WORDS,
	"ModelEndpoint.deprecation": change(
		{ deprecation: { sunset: "2030-01-01" } },
		{ deprecation: { sunset: "2029-01-01" } },
	),
	"ModelEndpoint.description": WORDS,
	"ModelEndpoint.errors": [failing({}), of({ errors: [] })],
	"ModelEndpoint.groupIds": PLACE,
	"ModelEndpoint.id": change({}, { id: "notes.read" }),
	"ModelEndpoint.idempotency": change({}, { idempotency: "required" }),
	"ModelEndpoint.method": change({}, { method: "PUT" }),
	"ModelEndpoint.name": PLACE,
	"ModelEndpoint.operation": change({ operation: { result: object } }, {}),
	"ModelEndpoint.operation.progress": change(
		{ operation: { progress: object, result: object } },
		{ operation: { progress: text, result: object } },
	),
	"ModelEndpoint.operation.result":
		"the body of the 202 answer, compared there",
	"ModelEndpoint.pagination": paged(cursor, undefined),
	"ModelEndpoint.path": change({}, { path: "/other" }),
	"ModelEndpoint.request": [request({}), request({ body: binary })],
	"ModelEndpoint.responses": [answer({}), of({ responses: [] })],
	"ModelEndpoint.scopes": change({}, { scopes: ["notes:read"] }),
	"ModelEndpoint.serverRules": change({}, { serverRules: ["/body/a"] }),
	"ModelEndpoint.stability": change({}, { stability: "preview" }),
	"ModelEndpoint.stream": change(
		{ stream: { events: { a: object } } },
		{ stream: { events: {} } },
	),
	"ModelEndpoint.summary": WORDS,
	"ModelError.code": [failing({}), failing({ code: "other" })],
	"ModelError.description": WORDS,
	"ModelError.details": [failing({}), failing({ details: undefined })],
	"ModelError.resolution": WORDS,
	"ModelError.status": [failing({}), failing({ status: 410 })],
	"ModelEvent.data": [
		model({ events: [event] }),
		model({ events: [{ ...event, data: text }] }),
	],
	"ModelEvent.dataInput": "what our own sender passes; receivers read `data`",
	"ModelEvent.description": WORDS,
	"ModelEvent.examples": WORDS,
	"ModelEvent.source": [
		model({ events: [event] }),
		model({ events: [{ ...event, source: "urn:y" }] }),
	],
	"ModelEvent.touches": "which data a client reads again; nothing fails",
	"ModelEvent.type": "part of `wireType`",
	"ModelEvent.version": "part of `wireType`",
	"ModelEvent.wireType": [
		model({ events: [event] }),
		model({ events: [{ ...event, wireType: "com.example.saved.v2" }] }),
	],
	"ModelExample.description": WORDS,
	"ModelExample.name": WORDS,
	"ModelExample.value": WORDS,
	"ModelGroup.description": WORDS,
	"ModelGroup.groups": PLACE,
	"ModelGroup.ids": PLACE,
	"ModelGroup.title": WORDS,
	"ModelJson.kind": [request({ body: json }), request({ body: binary })],
	"ModelJson.schema": [
		answer({}),
		answer({ body: { kind: "json", schema: text } }),
	],
	"ModelRequest.body": [request({ body: json }), request({})],
	"ModelRequest.cookies": [request({}), request({ cookies: needs() })],
	"ModelRequest.headers": [request({}), request({ headers: needs() })],
	"ModelRequest.params": [request({}), request({ params: needs() })],
	"ModelRequest.query": [
		request({}),
		request({ query: { arrays: [], schema: needs() } }),
	],
	"ModelRequest.query.arrays": [
		request({ query: { arrays: [], schema: object } }),
		request({ query: { arrays: ["a"], schema: object } }),
	],
	"ModelRequest.query.schema": [
		request({ query: { arrays: [], schema: object } }),
		request({ query: { arrays: [], schema: needs() } }),
	],
	"ModelResponse.body": [answer({}), answer({ body: undefined })],
	"ModelResponse.cookies": [answer({ cookies: object }), answer({})],
	"ModelResponse.description": WORDS,
	"ModelResponse.examples": WORDS,
	"ModelResponse.headers": [answer({ headers: object }), answer({})],
	"ModelResponse.status": [answer({}), answer({ status: 201 })],
	"ModelWebhook.description": WORDS,
	"ModelWebhook.wireType": [
		model({
			events: [event],
			webhooks: [{ description: "x", wireType: event.wireType }],
		}),
		model({ events: [event], webhooks: [] }),
	],
	"OffsetPaginationConfig.limits": paged(
		{ ...offset(), limits: { default: 10, max: 20 } },
		{ ...offset(), limits: { default: 5, max: 20 } },
	),
	"OffsetPaginationConfig.request": paged(offset(), {
		...offset(),
		request: { limit: "take", offset: "offset" },
	}),
	"OffsetPaginationConfig.response": paged(offset(), {
		...offset(),
		response: { items: "rows", total: "total" },
	}),
	"OffsetPaginationConfig.style": paged(offset(), cursor),
	"PageLimits.default": paged(cursor, {
		...cursor,
		limits: { default: 5, max: 20 },
	}),
	"PageLimits.max": paged(cursor, {
		...cursor,
		limits: { default: 10, max: 15 },
	}),
};

function needs() {
	return { properties: { b: text }, required: ["b"], type: "object" };
}
function offset() {
	return {
		request: { limit: "limit", offset: "offset" },
		response: { items: "items", total: "total" },
		style: "offset",
	};
}

/** Where each interface of the model is declared. */
const SOURCES: Readonly<Record<string, readonly string[]>> = {
	"agent.ts": ["AgentPolicy"],
	"approval-follow.ts": ["ApprovalFollow"],
	"conventions.ts": ["ConventionsConfig"],
	"endpoint.ts": ["Deprecation"],
	"model/model.ts": [
		"ApiModel",
		"ModelBinary",
		"ModelEndpoint",
		"ModelError",
		"ModelEvent",
		"ModelExample",
		"ModelGroup",
		"ModelJson",
		"ModelRequest",
		"ModelResponse",
		"ModelWebhook",
	],
	"pagination.ts": [
		"CursorPaginationConfig",
		"FlatPaginationConfig",
		"OffsetPaginationConfig",
		"PageLimits",
	],
};

/** The fields of a declaration, nested objects written over several lines too. */
const fieldsOf = (source: string, name: string): string[] => {
	const start = source.search(
		new RegExp(`^export (?:interface|type) ${name}\\b`, "mu"),
	);
	const rest = source.slice(start);
	const block = rest.slice(0, rest.search(/\n\}|;\n\n/u));
	// A union repeats its fields; its indentation says nothing about nesting.
	const union = rest.startsWith(`export type ${name} `);
	const parents: string[] = [];
	const found = new Set<string>();
	for (const [, tabs = "", field = ""] of block.matchAll(
		union ? /^(\t*).*?\breadonly (\w+)\??:/gmu : /^(\t+)readonly (\w+)\??:/gmu,
	)) {
		parents.length = union ? 0 : tabs.length - 1;
		parents.push(field);
		found.add(`${name}.${parents.join(".")}`);
	}
	return [...found];
};

test("every field of the model is compared or has a reason", async () => {
	const src = path.join(import.meta.dir, "../../openapi/src");
	const fields: string[] = [];
	for (const [file, names] of Object.entries(SOURCES)) {
		const source = (await Bun.file(path.join(src, file)).text()).replaceAll(
			"\r\n",
			"\n",
		);
		fields.push(...names.flatMap((name) => fieldsOf(source, name)));
	}
	// An interface that the model gets must be listed in SOURCES.
	const model = await Bun.file(path.join(src, "model/model.ts")).text();
	const declared = [...model.matchAll(/^export interface (\w+)/gmu)].map(
		([, name]) => name ?? "",
	);
	expect(
		declared.filter(
			(name) =>
				name !== "ModelOptions" && !SOURCES["model/model.ts"]?.includes(name),
		),
	).toEqual([]);
	expect(fields.toSorted()).toEqual(Object.keys(FIELDS).toSorted());
});

const COMPARED = Object.entries(FIELDS).flatMap(([field, entry]) =>
	typeof entry === "string" ? [] : [[field, entry] as const],
);

test.each(COMPARED)("a change of %s is seen", (_field, [before, after]) => {
	const changes = compareModels(toModel(before), toModel(after), {
		now: new Date("2026-12-27T00:00:00Z"),
	});
	expect(changes.length).toBeGreaterThan(0);
});

import { expect, test } from "bun:test";
import {
	defineError,
	defineOperation,
	definePagination,
	defineQuery,
	defineRequest,
	defineResponse,
	defineStream,
} from "@padosoft/openapi";
import { openEnum, untrustedText } from "@padosoft/openapi/validation/zod";
import { z } from "zod";

import { type Finding, PAGES } from "../src/index";
import { DIFF_PAGES } from "../src/pages-diff";
import { answer, body, one } from "./check-helpers";

type Changes = Record<string, unknown>;

/** A finding, and the endpoint after doing what its `fix` says. */
type Fix = readonly [code: Finding["code"], broken: Changes, fixed: Changes];

const made = {
	method: "POST",
	responses: { 201: defineResponse({ description: "Made." }) },
};
const patched = {
	method: "PATCH",
	responses: {
		200: defineResponse({ description: "It." }),
	},
};
const tagged = {
	concurrency: "if_match",
	method: "PATCH",
	responses: {
		200: defineResponse({
			description: "It.",
			headers: z.object({ etag: z.string() }),
		}),
	},
};
const stream = {
	method: "POST",
	responses: {},
	stream: defineStream({ events: { seen: z.object({}) } }),
};
const operation = {
	method: "POST",
	operation: defineOperation({ result: z.object({}) }),
	responses: {},
};
const query = z.object({
	a: z.array(z.string().max(5)).max(2).describe("x"),
});
const failing = (code: string) => ({
	errors: [
		defineError({ code, description: "x", resolution: "x", status: 404 }),
	],
});
const flat = definePagination({
	items: "items",
	limit: "limit",
	offset: "offset",
	total: "total",
});
const page = (limit: z.ZodType) => ({
	pagination: flat,
	request: defineRequest({
		query: z.object({ limit, offset: z.coerce.number<number>().optional() }),
	}),
	responses: {
		200: defineResponse({
			body: z.object({ items: z.array(z.int()), total: z.int() }),
			description: "It.",
		}),
	},
});
const write = { effect: "write", expose: true };

const FIXES: readonly Fix[] = [
	[
		"agent_effect_mismatch",
		{ agent: { effect: "read", expose: true }, method: "PUT" },
		{ agent: { ...write, describe: "Change it" }, method: "PUT" },
	],
	[
		"closed_enum_response",
		answer(z.object({ s: z.enum(["a", "b"]) })),
		answer(z.object({ s: openEnum(["a", "b"]) })),
	],
	["code_case", failing("not_here"), failing("notHere")],
	[
		"invalid_description",
		{ description: "Get it" },
		{ description: "Returns the one thing, to show it." },
	],
	[
		"invalid_example",
		answer(z.object({ a: z.string() }), { a: 1 }),
		answer(z.object({ a: z.string() }), { a: "b" }),
	],
	["invalid_summary", { summary: "Get it." }, { summary: "Get it" }],
	[
		"missing_agent_describe",
		{ agent: write, method: "PUT" },
		{ agent: { ...write, describe: "Change it" }, method: "PUT" },
	],
	[
		"missing_array_limit",
		body(z.object({ a: z.array(z.int()).describe("x") })),
		body(z.object({ a: z.array(z.int()).max(9).describe("x") })),
	],
	[
		"missing_concurrency",
		{ method: "DELETE" },
		{ concurrency: "if_match", method: "DELETE" },
	],
	["missing_concurrency", patched, tagged],
	[
		"missing_field_description",
		body(z.object({ a: z.int() })),
		body(z.object({ a: z.int().describe("How many.") })),
	],
	["missing_idempotency", made, { ...made, idempotency: "required" }],
	["missing_idempotency", operation, { ...operation, idempotency: "required" }],
	[
		"missing_page_limit",
		page(z.coerce.number<number>().optional()),
		page(z.coerce.number<number>().max(100).optional()),
	],
	["missing_scopes", { scopes: [] }, { scopes: ["a:read"] }],
	["missing_scopes", { scopes: [] }, { actors: ["person"], scopes: [] }],
	["missing_scopes", { scopes: [] }, { access: "public", scopes: undefined }],
	[
		"missing_scopes",
		{ ...made, idempotency: "required", scopes: [] },
		{ ...made, access: "public", scopes: undefined },
	],
	[
		"missing_text_limit",
		body(z.object({ a: z.string() })),
		body(z.object({ a: z.string().max(9) })),
	],
	[
		"placeholder_text",
		{ description: "TODO: write it" },
		{ description: "Returns the one thing, to show it." },
	],
	[
		"query_array_not_declared",
		{ request: defineRequest({ query }) },
		{
			request: defineRequest({ query: defineQuery(query, { arrays: ["a"] }) }),
		},
	],
	[
		"response_not_plain_json",
		answer(z.object({ at: z.date() })),
		answer(z.object({ at: z.iso.datetime() })),
	],
	[
		"response_shape_changes",
		answer(z.object({ a: z.int().default(1) })),
		answer(z.object({ a: z.int() })),
	],
	[
		"unbounded_list",
		answer(z.object({ items: z.array(z.int()) })),
		answer(z.object({ items: z.array(z.int()).max(9) })),
	],
	["undeclared_scope", { scopes: ["b:read"] }, { scopes: ["a:read"] }],
	[
		"unknown_describe_pointer",
		{ agent: { ...write, describe: "Do {/body/none}" }, method: "PUT" },
		{ agent: { ...write, describe: "Do it" }, method: "PUT" },
	],
	[
		"unmarked_outside_text",
		{
			agent: { effect: "read", expose: true },
			...answer(z.object({ a: untrustedText() })),
		},
		{
			agent: { effect: "read", expose: true, untrustedContent: true },
			...answer(z.object({ a: untrustedText() })),
		},
	],
	["verb_in_path", { path: "/create" }, { path: "/creations" }],
];

/** Codes whose fix is not a change of one endpoint, and why. */
const BY_HAND: Readonly<Record<string, string>> = {
	assumed_subject: "a choice about the PHP handler",
	endpoints_per_file: "moves source text between files",
	field_case: "renames a field the author chose",
	invalid_allow: "needs a reason in the author's words",
	missing_endpoint_file: "moves source text between files",
	missing_example: "needs a value that is true of the API",
	missing_handler_file: "moves source text between files",
	missing_page_field: "adds a field to the schema, or changes the pagination",
	name_clash: "renames what the author chose",
	opaque_rule: "implemented in PHP",
	opaque_rules_unchecked: "needs an adapter for a schema library",
	outdated_generated_file: "run `openapi generate`; generate.test covers it",
	personal_email_in_example: "replaces a value in an example",
	reserved_name: "renames what the author chose",
	secret_in_example: "replaces a value in an example, and revokes a secret",
	singular_collection: "renames a path",
	stale_generated_file: "run `openapi generate`; generators.test covers it",
	unknown_endpoint_file: "add the endpoint to its group, or delete the file",
	unknown_event_file: "add the event to the API, or delete the file",
	unknown_handler_file: "delete the file, or add the endpoint",
	unknown_subject: "a choice about the PHP handler",
	unknown_touched_endpoint: "names an endpoint of this API",
	unsupported_by_client: "changes what the endpoint does",
	unsupported_by_php: "changes what the endpoint does",
	unused_allow: "deletes an entry of `allow`",
};

test.each(FIXES)("the fix of %s works", async (code, broken, fixed) => {
	expect(await one(broken)).toContain(code);
	expect(await one(fixed)).not.toContain(code);
});

// Both take no `idempotency`, so asking for it would ask for the impossible.
test.each([
	["a public POST", { ...made, access: "public", scopes: undefined }],
	["a POST that streams", stream],
])("%s is not asked for an idempotency key", async (_, changes) => {
	expect(await one(changes)).not.toContain("missing_idempotency");
});

test("every code of `openapi check` has a fix that is tried, or a reason", () => {
	const tried = new Set<string>(FIXES.map(([code]) => code));
	expect(
		Object.keys(PAGES).filter(
			(code) => !(tried.has(code) || code in BY_HAND || code in DIFF_PAGES),
		),
	).toEqual([]);
	expect([...tried].filter((code) => code in BY_HAND)).toEqual([]);
});

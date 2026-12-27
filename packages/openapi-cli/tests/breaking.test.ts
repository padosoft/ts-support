import { expect, test } from "bun:test";
import {
	type ConventionsConfig,
	defineApi,
	defineConventions,
	defineEndpoint,
	defineEndpointGroup,
	defineEvent,
	definePagination,
	defineRequest,
	defineResponse,
	defineWebhook,
	type EndpointConfig,
} from "@padosoft/openapi";
import { buildApiModel } from "@padosoft/openapi/model";
import { z } from "zod";

import { compareModels, type DiffCode } from "../src/index";

interface Api {
	readonly conventions?: ConventionsConfig;
	/** Changes to the one endpoint; `null` when it is gone. */
	readonly endpoint?: Record<string, unknown> | null;
	readonly event?: {
		readonly data?: z.ZodObject;
		readonly source?: string;
		readonly webhook?: boolean;
	};
}

/** A whole API through the real definitions, as a release would be built. */
const build = ({ conventions, endpoint = {}, event }: Api) => {
	const config = {
		agent: { expose: false },
		description: "x",
		method: "POST",
		path: "/",
		responses: { 204: defineResponse({ description: "x" }) },
		scopes: ["a:read"],
		summary: "x",
		...endpoint,
	};
	const saved = event
		? defineEvent({
				data: event.data ?? z.object({ a: z.string() }),
				description: "x",
				source: event.source ?? "urn:example:notes",
				type: "com.example.note.saved",
				version: 1,
			})
		: undefined;
	return buildApiModel(
		defineApi({
			...(conventions
				? { conventions: defineConventions(conventions) }
				: undefined),
			description: "x",
			...(saved ? { events: [saved] } : undefined),
			groups: [
				defineEndpointGroup({
					description: "x",
					endpoints:
						endpoint === null
							? {}
							: // SAFETY: each row is a definition that is valid at run time.
								{ one: defineEndpoint(config as unknown as EndpointConfig) },
					id: "notes",
					path: "/notes",
					title: "x",
				}),
			],
			scopes: { "a:read": "x", "a:write": "x" },
			title: "x",
			version: "1.0.0",
			...(saved && event?.webhook
				? { webhooks: [defineWebhook({ description: "x", event: saved })] }
				: undefined),
		}),
	);
};

const takes = (body: z.ZodType): Api => ({
	endpoint: { request: defineRequest({ body }) },
});
const sends = (body: z.ZodType): Api => ({
	endpoint: {
		responses: { 200: defineResponse({ body, description: "x" }) },
	},
});
/** A field `a` in the body of the request, or of the answer. */
const sent = (a: z.ZodType) => takes(z.object({ a }));
const answered = (a: z.ZodType) => sends(z.object({ a }));

const page = z.object({
	items: z.array(z.string()),
	next: z.string().nullable(),
	other: z.array(z.string()),
	rest: z.string().nullable(),
});
const paged = (response: { items: string; next: string } | null): Api => ({
	endpoint: {
		method: "GET",
		...(response
			? {
					pagination: definePagination({
						request: { cursor: "cursor", limit: "limit" },
						response,
						style: "cursor",
					}),
				}
			: undefined),
		request: defineRequest({
			query: z.object({
				cursor: z.string().optional(),
				limit: z.coerce.number<number>().int().optional(),
			}),
		}),
		responses: { 200: defineResponse({ body: page, description: "x" }) },
	},
});
const pages = { items: "items", next: "next" };

type Row = readonly [kind: string, before: Api, after: Api, code: DiffCode];

const text = z.string();

/** The table of breaking changes in the specification, row by row. */
const ROWS: readonly Row[] = [
	[
		"add a required request field",
		takes(z.object({})),
		sent(text),
		"field_added_required",
	],
	["remove a request field", sent(text), takes(z.object({})), "field_removed"],
	[
		"remove a response field",
		answered(text),
		sends(z.object({})),
		"field_removed",
	],
	[
		"rename a request field",
		sent(text),
		takes(z.object({ b: text })),
		"field_removed",
	],
	[
		"rename a response field",
		answered(text),
		sends(z.object({ b: text })),
		"field_removed",
	],
	[
		"make a response field nullable",
		answered(text),
		answered(text.nullable()),
		"field_made_nullable",
	],
	[
		"make a response field optional",
		answered(text),
		answered(text.optional()),
		"field_made_optional",
	],
	[
		"stop taking null",
		sent(text.nullable()),
		sent(text),
		"field_no_longer_nullable",
	],
	[
		"make a request field required",
		sent(text.optional()),
		sent(text),
		"field_made_required",
	],
	["tighten a length", sent(text.max(9)), sent(text.max(5)), "limit_tightened"],
	[
		"add a smallest number",
		sent(z.number()),
		sent(z.number().min(1)),
		"limit_tightened",
	],
	[
		"take fewer items",
		sent(z.array(text).max(9)),
		sent(z.array(text).max(5)),
		"limit_tightened",
	],
	["add a pattern", sent(text), sent(text.regex(/^a+$/u)), "limit_tightened"],
	[
		"change a pattern",
		sent(text.regex(/^a+$/u)),
		sent(text.regex(/^b+$/u)),
		"cannot_compare",
	],
	["change a type", sent(text), sent(z.number()), "type_changed"],
	[
		"remove a request enum value",
		sent(z.enum(["a", "b"])),
		sent(z.enum(["a"])),
		"enum_value_removed",
	],
	[
		"add a value to a closed response enum",
		answered(z.enum(["a"])),
		answered(z.enum(["a", "b"])),
		"enum_value_added",
	],
	["remove an endpoint", {}, { endpoint: null }, "endpoint_removed"],
	["change a path", {}, { endpoint: { path: "/other" } }, "path_changed"],
	["change a method", {}, { endpoint: { method: "PUT" } }, "method_changed"],
	[
		"require a new scope",
		{},
		{ endpoint: { scopes: ["a:read", "a:write"] } },
		"scope_added",
	],
	["remove pagination", paged(pages), paged(null), "pagination_removed"],
	[
		"take the items from another field",
		paged(pages),
		paged({ items: "other", next: "next" }),
		"pagination_changed",
	],
	[
		"take the cursor from another field",
		paged(pages),
		paged({ items: "items", next: "rest" }),
		"pagination_changed",
	],
	[
		"add a rule only the server can check",
		sent(text),
		{ endpoint: { ...sent(text).endpoint, serverRules: ["/body/a"] } },
		"server_rule_added",
	],
	[
		"change the base of the error types",
		{ conventions: { errorTypeBase: "https://a.example/" } },
		{ conventions: { errorTypeBase: "https://b.example/" } },
		"error_type_base_changed",
	],
	[
		"stop being public",
		{ endpoint: { access: "public", scopes: undefined } },
		{},
		"access_closed",
	],
	[
		"require a field in event data",
		{ event: {} },
		{ event: { data: z.object({ a: text, b: text }) } },
		"field_added_required",
	],
	[
		"tighten a limit in event data",
		{ event: {} },
		{ event: { data: z.object({ a: text.max(5) }) } },
		"limit_tightened",
	],
	[
		"send events from another source",
		{ event: {} },
		{ event: { source: "urn:example:other" } },
		"event_source_changed",
	],
	[
		"remove a webhook",
		{ event: { webhook: true } },
		{ event: {} },
		"webhook_removed",
	],
];

test.each(ROWS)("breaking: %s", (_, before, after, code) => {
	const changes = compareModels(build(before), build(after), {
		now: new Date("2026-12-27T00:00:00Z"),
	});
	expect(
		changes
			.filter(({ compatibility }) => compatibility === "breaking")
			.map((change) => change.code),
	).toContain(code);
});

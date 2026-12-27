import { expect, test } from "bun:test";

import {
	defineAgentApproval,
	defineApi,
	defineConventions,
	defineEndpoint,
	defineEndpointGroup,
	defineError,
	defineEvent,
	defineExample,
	defineOperation,
	definePagination,
	defineRequest,
	defineResponse,
	defineStream,
	defineWebhook,
} from "@padosoft/openapi";
import { type ApiModel, buildApiModel } from "@padosoft/openapi/model";
import { z } from "zod";

import { agentGuide, document, typescriptClient } from "../src/index";

/** Tries to end every kind of comment, string and block, and to run code. */
const ATTACK =
	' */ globalThis.PWNED(); /* "); globalThis.PWNED(); (" \' \\ `); globalThis.PWNED(); ` \u0024{globalThis.PWNED()} \u2028globalThis.PWNED()\u2029\n```\nglobalThis.PWNED()\n<!-- */';

/** One API with every place a definition has for a text. */
const build = (): ApiModel => {
	const text = z.string().meta({ description: "A field.", examples: ["a"] });
	const body = z.object({ name: text, note: text.optional() });
	const rows = z.object({ items: z.array(text), next: z.string().nullable() });
	const list = defineEndpoint({
		agent: { effect: "read", expose: true, untrustedContent: true },
		description: "Lists.",
		method: "GET",
		pagination: definePagination({
			request: { cursor: "cursor", limit: "limit" },
			response: { items: "items", next: "next" },
			style: "cursor",
		}),
		path: "/items",
		request: defineRequest({
			query: z.object({
				cursor: text.optional(),
				limit: z.coerce.number<number>().optional(),
			}),
		}),
		responses: {
			200: defineResponse({
				body: rows,
				description: "A page.",
				examples: [
					defineExample(rows, {
						description: "All.",
						name: "One",
						value: { items: ["a"], next: null },
					}),
				],
			}),
		},
		summary: "List",
	});
	const change = defineEndpoint({
		agent: { describe: "Change it", effect: "write", expose: true },
		concurrency: "if_match",
		deprecated: {
			reason: "Old.",
			replacement: "new one",
			since: "2026-01-01",
		},
		description: "Changes.",
		errors: [
			defineError({
				code: "tooBig",
				description: "Too big.",
				details: z.object({ limit: text }),
				resolution: "Send less.",
				status: 413,
			}),
		],
		method: "PATCH",
		path: "/items",
		request: defineRequest({ body }),
		responses: {
			200: defineResponse({ body, description: "It." }),
		},
		scopes: ["items:write"],
		summary: "Change",
	});
	const render = defineEndpoint({
		agent: { effect: "write", expose: true },
		description: "Renders.",
		idempotency: "required",
		method: "POST",
		operation: defineOperation({ result: z.object({ url: text }) }),
		path: "/renders",
		responses: {},
		summary: "Render",
	});
	const watch = defineEndpoint({
		agent: { expose: false },
		description: "Watches.",
		method: "GET",
		path: "/changes",
		responses: {},
		stream: defineStream({ events: { changed: body } }),
		summary: "Watch",
	});
	const saved = defineEvent({
		data: body,
		description: "Saved.",
		source: "urn:example:items",
		touches: ["items.list"],
		type: "com.example.item.saved",
		version: 1,
	});
	return buildApiModel(
		defineApi({
			agentApproval: defineAgentApproval({
				body: z.object({
					object: z.literal("proposal"),
					operation_url: z.string().nullable(),
					status: z.enum(["pending", "approved"]),
				}),
				follow: {
					approved: "approved",
					operation: "operation_url",
					pending: "pending",
					status: "status",
				},
			}),
			conventions: defineConventions({ errorTypeBase: "https://x.example/" }),
			description: "An API.",
			events: [saved],
			groups: [
				defineEndpointGroup({
					description: "Items.",
					endpoints: { change, list, render, watch },
					id: "items",
					path: "/v1",
					title: "Items",
				}),
			],
			scopes: { "items:write": "Change items." },
			title: "Title",
			version: "1.0.0",
			webhooks: [defineWebhook({ description: "When saved.", event: saved })],
		}),
	);
};

/** Strings that are no text: names the code is written with, and fixed words. */
const FIXED_KEYS = new Set([
	"$defs",
	"$ref",
	"$schema",
	"actors",
	"concurrency",
	"effect",
	"format",
	"groupIds",
	"id",
	"idempotency",
	"ids",
	"kind",
	"method",
	"pattern",
	"stability",
	"style",
	"touches",
]);
const TYPES = new Set([
	"array",
	"boolean",
	"integer",
	"null",
	"number",
	"object",
	"string",
]);

/**
 * The model with every other text made hostile, names of fields and events
 * included. A field that the model gets later is hostile without a change here.
 */
const poison = (value: unknown, key: string, parent: string): unknown => {
	if (typeof value === "string") {
		// The name of an endpoint is an identifier that definitions check.
		const fixed =
			FIXED_KEYS.has(key) ||
			(key === "name" && parent === "endpoints") ||
			(key === "type" && TYPES.has(value));
		return fixed ? value : `${value}${ATTACK}`;
	}
	if (Array.isArray(value)) {
		// The list of events holds events; only a map of events has names as keys.
		return value.map((item) =>
			poison(item, key === "events" ? "" : key, key || parent),
		);
	}
	if (typeof value !== "object" || value === null) {
		return value;
	}
	const named = ["events", "properties", "scopes"].includes(key);
	return Object.fromEntries(
		Object.entries(value).map(([name, item]) => [
			named && !Array.isArray(value) ? `${name}${ATTACK}` : name,
			poison(item, named ? "" : name, named ? parent : key || parent),
		]),
	);
};

/** JavaScript without its strings: what is left is what runs. */
const code = (typescript: string): string =>
	new Bun.Transpiler({ loader: "ts" })
		.transformSync(typescript)
		.replaceAll(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/gu, '""');

const model = build();
// SAFETY: the same shape, with other texts.
const hostile = poison(model, "", "") as ApiModel;

const generated = (): ReadonlyMap<string, string> => {
	const outputs = [
		typescriptClient({
			contractImport: { module: `./api${ATTACK}`, name: "api" },
			dir: ".",
			name: "Client",
		}),
		agentGuide({ clientName: "Client", file: "AGENTS.md" }),
		document({ file: "openapi.json" }),
	];
	return new Map(
		outputs.flatMap(({ generator, options }) =>
			generator
				.generate(hostile, options)
				.map(({ content, path }) => [path, content] as const),
		),
	);
};

test("the walk reaches the texts of the model", () => {
	const text = JSON.stringify(hostile);
	expect(text.split("PWNED").length).toBeGreaterThan(200);
});

test("no text of a definition is code in any TypeScript file", () => {
	const files = [...generated()].filter(([file]) => file.endsWith(".ts"));
	expect(files.length).toBeGreaterThanOrEqual(4);
	for (const [file, content] of files) {
		expect([file, code(content).includes("PWNED")]).toEqual([file, false]);
	}
});

test("no text of a definition leaves its place in the guide", () => {
	const guide = generated().get("AGENTS.md") ?? "";
	const parts = guide.split(/^```(?:ts)?$/mu);
	// Every fence that opens also closes, and only the examples are fenced.
	expect(parts.length).toBe(2 * model.endpoints.length + 1);
	for (const [index, part] of parts.entries()) {
		if (index % 2 === 1) {
			expect(code(part).includes("PWNED")).toBe(false);
		} else {
			// The header is the only comment; what a code span holds is shown as is.
			const prose = part.replaceAll(
				/(?<!`)(`+)(?!`)[^\n]*?(?<!`)\1(?!`)/gu,
				"",
			);
			expect(prose.split("<!--").length).toBe(index === 0 ? 2 : 1);
		}
	}
});

test("the OpenAPI document is JSON with the texts as they are", () => {
	const text = generated().get("openapi.json") ?? "";
	expect(JSON.parse(text).info.title).toBe(`Title${ATTACK}`);
});

import { expect, test } from "bun:test";
import {
	Client,
	StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";

import { createOpenApiDocument } from "../src/document/index";
import { createContractMcp } from "../src/mcp/index";
import { createMockFetch } from "../src/mock/index";
import { buildApiModel } from "../src/model/index";
import { featureApi } from "./feature-fixture";

// SAFETY: the test reads the document as plain data.
const document = createOpenApiDocument(featureApi) as unknown as {
	components: { schemas: { Problem: { properties: object } } };
	paths: Record<string, Record<string, Record<string, unknown>>>;
};

test("OpenAPI says what every field of an endpoint needs and answers", () => {
	const create = document.paths["/notes"]?.["post"];
	expect(create).toMatchObject({
		parameters: [{ name: "Idempotency-Key", required: true }],
		"x-agent-describe": "Add the note {/body/text}",
	});
	expect(Object.keys(create?.["responses"] ?? {})).toEqual([
		"201",
		"202",
		"400",
		"401",
		"403",
		"409",
		"413",
		"415",
		"422",
		"500",
	]);
	expect(JSON.stringify(create)).toContain("idempotency_key_reused");
	const update = document.paths["/notes/{note_id}"]?.["patch"];
	expect(update).toMatchObject({
		deprecated: true,
		parameters: [{ name: "note_id" }, { name: "If-Match", required: true }],
		requestBody: { content: { "application/merge-patch+json": {} } },
		responses: {
			200: { headers: { Deprecation: {}, ETag: {}, Sunset: {} } },
			412: {},
			428: {},
		},
	});
	expect(document.paths["/notes/{note_id}/renders"]?.["post"]).toMatchObject({
		responses: { 202: { headers: { Location: {}, "Retry-After": {} } } },
	});
	expect(document.paths["/notes/changes"]?.["get"]).toMatchObject({
		responses: {
			200: { content: { "text/event-stream": { "x-events": {} } } },
		},
	});
	expect(document.paths["/notes"]?.["get"]).toMatchObject({
		responses: { 200: { headers: { Link: {} } } },
		"x-pagination": { style: "cursor" },
	});
	expect(Object.keys(document.components.schemas.Problem.properties)).toContain(
		"instance",
	);
	expect(createOpenApiDocument(buildApiModel(featureApi))).toEqual(
		createOpenApiDocument(featureApi),
	);
});

test("MCP tools take if_match and idempotency_key and send the headers", async () => {
	const sent: Request[] = [];
	const mcp = createContractMcp(featureApi, {
		call: async (request) => {
			sent.push(request);
			return Response.json({ ok: true }, { headers: { etag: '"2"' } });
		},
		instructions: "x",
		name: "notes",
		onError: (error) => {
			throw error;
		},
	});
	const client = new Client({ name: "test", version: "1" });
	await client.connect(
		new StreamableHTTPClientTransport(new URL("http://test/mcp"), {
			fetch: async (url, init) => await mcp(new Request(String(url), init)),
		}),
	);
	const { tools } = await client.listTools();
	const schemaOf = (name: string) =>
		tools.find((tool) => tool.name === name)?.inputSchema;
	expect(schemaOf("notes_create")?.required).toEqual([
		"body",
		"idempotency_key",
	]);
	expect(schemaOf("notes_update")?.required).toEqual([
		"params",
		"body",
		"if_match",
	]);
	await client.callTool({
		arguments: { body: { text: "a" }, idempotency_key: "k-1" },
		name: "notes_create",
	});
	const answer = await client.callTool({
		arguments: {
			body: { text: "b" },
			if_match: '"1"',
			params: { note_id: "7" },
		},
		name: "notes_update",
	});
	expect(sent[0]?.headers.get("idempotency-key")).toBe('"k-1"');
	expect(sent[1]?.headers.get("if-match")).toBe('"1"');
	expect(JSON.stringify(answer.content)).toContain('ETag: \\"2\\"');
	await client.close();
});

test("an exposed stream cannot be a tool", async () => {
	const { listAgentTools } = await import("../src/mcp/index");
	const { defineApi, defineEndpoint, defineEndpointGroup, defineStream } =
		await import("../src/index");
	const { z } = await import("zod");
	const api = defineApi({
		description: "x",
		groups: [
			defineEndpointGroup({
				description: "x",
				endpoints: {
					watch: defineEndpoint({
						agent: { effect: "read", expose: true },
						description: "x",
						method: "GET",
						path: "/",
						responses: {},
						stream: defineStream({ events: { a: z.string() } }),
						summary: "x",
					}),
				},
				id: "x",
				path: "/x",
				title: "x",
			}),
		],
		title: "x",
		version: "1",
	});
	expect(() => listAgentTools(api)).toThrow("stream");
});

test("the mock answers operations and streams", async () => {
	const fetch = createMockFetch(featureApi);
	const created = await fetch(
		new Request("http://mock/notes", { method: "POST" }),
	);
	expect(created.status).toBe(201);
	const rendered = await fetch(
		new Request("http://mock/notes/1/renders", { method: "POST" }),
	);
	expect(await rendered.json()).toMatchObject({ object: "operation" });
	const watched = await fetch(new Request("http://mock/notes/changes"));
	expect(await watched.text()).toContain("event: changed");
});

test("the 202 of an action that waits for approval declares Location", () => {
	const { paths } = createOpenApiDocument(featureApi);
	expect(paths["/notes"]?.["post"]).toMatchObject({
		responses: {
			202: { headers: { Location: { schema: { type: "string" } } } },
		},
	});
});

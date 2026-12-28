import { expect, test } from "bun:test";
import {
	Client,
	StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import type { Endpoint, RequestConfig } from "../src/index";
import {
	defineApi,
	defineEndpoint,
	defineEndpointGroup,
	defineRequest,
} from "../src/index";
import { createContractMcp } from "../src/mcp/index";
import {
	chainSchema,
	contract,
	namedParamsSchema,
	optionalBodySchema,
	treeSchema,
} from "./fixture";

test("agents see exposed endpoints and call them", async () => {
	const calls: string[] = [];
	const mcp = createContractMcp(contract, {
		call: async (request) => {
			calls.push(
				`${request.method} ${new URL(request.url).pathname} ${await request.text()}`,
			);
			return Response.json({ ok: true });
		},
		instructions: "Notes for tests.",
		name: "notes",
		onError: (error) => {
			throw error;
		},
	});
	const client = new Client({ name: "test", version: "1.0.0" });
	await client.connect(
		new StreamableHTTPClientTransport(new URL("http://test/mcp"), {
			fetch: async (url, init) => await mcp(new Request(String(url), init)),
		}),
	);
	const { tools } = await client.listTools();
	expect(tools.map(({ name }) => name)).toEqual(["notes_list", "notes_update"]);
	expect(tools[0]?.annotations?.readOnlyHint).toBe(true);
	const result = await client.callTool({
		arguments: { body: { text: "new" }, params: { id: "7" } },
		name: "notes_update",
	});
	expect(result.isError).toBe(false);
	expect(calls).toEqual(['PUT /notes/7 {"text":"new"}']);
	await client.close();
});

/** An agent connected to one tool, `x_run`, and the requests its calls make. */
const connectTo = async (path: `/${string}`, request: RequestConfig) => {
	const calls: string[] = [];
	const run = defineEndpoint<Endpoint["def"]>({
		agent: { effect: "write", expose: true },
		description: "x",
		method: "POST",
		path,
		request: defineRequest(request),
		responses: {},
		summary: "x",
	});
	const group = defineEndpointGroup({
		description: "x",
		endpoints: { run },
		id: "x",
		path: "/x",
		title: "x",
	});
	const mcp = createContractMcp(
		defineApi({
			description: "x",
			groups: [group],
			title: "x",
			version: "1",
		}),
		{
			call: async (sent) => {
				calls.push(`${new URL(sent.url).pathname} ${await sent.text()}`);
				return Response.json({ ok: true });
			},
			instructions: "x",
			name: "x",
			onError: (error) => {
				throw error;
			},
		},
	);
	const client = new Client({ name: "test", version: "1.0.0" });
	await client.connect(
		new StreamableHTTPClientTransport(new URL("http://test/mcp"), {
			fetch: async (url, init) => await mcp(new Request(String(url), init)),
		}),
	);
	return {
		call: async (input: Record<string, unknown>) =>
			await client.callTool({ arguments: input, name: "x_run" }),
		calls,
		client,
	};
};

test("an agent cannot leave the path of a tool", async () => {
	const { call, calls, client } = await connectTo("/{id}/pay", {
		params: namedParamsSchema,
	});
	const result = await call({ params: { id: ".." } });
	expect(result.isError).toBe(true);
	expect(JSON.stringify(result.content)).toContain("path parameter");
	expect(calls).toEqual([]);
	await client.close();
});

test("agents can send values that contain themselves", async () => {
	const { call, calls, client } = await connectTo("/", {
		body: treeSchema,
		query: chainSchema,
	});
	const body = { children: [{ children: [] }] };
	const valid = await call({ body, query: {} });
	expect(valid.isError).toBe(false);
	expect(calls).toEqual([`/x ${JSON.stringify(body)}`]);
	const invalid = await call({ body: { children: [{}] } });
	expect(invalid.isError).toBe(true);
	await client.close();
});

test("named parameters are required, optional bodies are not", async () => {
	const { client } = await connectTo("/{id}", {
		body: optionalBodySchema,
		params: namedParamsSchema,
	});
	const { tools } = await client.listTools();
	expect(tools[0]?.inputSchema.required).toEqual(["params"]);
	await client.close();
});

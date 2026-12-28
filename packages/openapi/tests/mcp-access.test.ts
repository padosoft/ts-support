import { expect, test } from "bun:test";
import {
	Client,
	StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";

import {
	defineApi,
	defineEndpoint,
	defineEndpointGroup,
	defineResponse,
} from "../src/index";
import { createContractMcp } from "../src/mcp/index";
import { createImplementer, implement } from "../src/server/index";

const base = {
	description: "x",
	method: "POST",
	responses: { 204: defineResponse({ description: "Done." }) },
	summary: "x",
} as const;
const writes = { effect: "write", expose: true } as const;
const api = defineApi({
	description: "x",
	groups: [
		defineEndpointGroup({
			description: "x",
			endpoints: {
				add: defineEndpoint({ ...base, agent: writes, path: "/add" }),
				hidden: defineEndpoint({ ...base, agent: writes, path: "/hidden" }),
				people: defineEndpoint({
					...base,
					agent: { expose: false },
					path: "/people",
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

const create = createImplementer<object>()(api);
const agents = new WeakSet<Request>();
const ran: string[] = [];
const server = implement(
	api,
	[
		create.handler("x.add", ({ actor, reply }) => {
			ran.push(`add by ${actor?.type}`);
			return reply(204);
		}),
		create.handler("x.hidden", ({ reply }) => {
			ran.push("hidden");
			return reply(204);
		}),
		create.handler("x.people", ({ reply }) => {
			ran.push("people");
			return reply(204);
		}),
	],
	{
		createContext: () => ({}),
		onError: (error) => {
			throw error;
		},
		resolveActor: ({ request }) => ({
			id: "1",
			type: agents.has(request) ? "agent" : "person",
		}),
	},
);

test("a tool that is hidden or not exposed cannot be called by its name", async () => {
	const sent: string[] = [];
	const mcp = createContractMcp(api, {
		call: async (request) => {
			sent.push(new URL(request.url).pathname);
			agents.add(request);
			return await server.fetch(request);
		},
		instructions: "x",
		isVisible: ({ id }) => id !== "x.hidden",
		name: "x",
		onError: () => undefined,
	});
	const client = new Client({ name: "test", version: "1.0.0" });
	await client.connect(
		new StreamableHTTPClientTransport(new URL("http://test/mcp"), {
			fetch: async (url, init) => await mcp(new Request(String(url), init)),
		}),
	);

	for (const name of ["x_hidden", "x_people"]) {
		const answer = await client.callTool({ name }).then(
			({ isError }) => isError,
			() => true,
		);
		expect(answer).toBe(true);
	}
	expect(sent).toEqual([]);
	expect(ran).toEqual([]);

	// A call marked as README says is seen by the server as an agent's.
	await client.callTool({ name: "x_add" });
	expect(ran).toEqual(["add by agent"]);
	await client.close();
});

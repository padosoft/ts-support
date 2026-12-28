import { expect, test } from "bun:test";
import {
	Client,
	StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { Hono } from "hono";
import { z } from "zod";

import { readEventStream } from "../src/client/fetch/event-stream";
import {
	defineApi,
	defineEndpoint,
	defineEndpointGroup,
	definePagination,
	defineRequest,
	defineResponse,
	defineStream,
} from "../src/index";
import { createContractMcp } from "../src/mcp/index";
import { createMockFetch } from "../src/mock/index";
import { mountOnHono } from "../src/server/hono";
import {
	createEventStream,
	createImplementer,
	createMemoryIdempotencyStore,
	implement,
} from "../src/server/index";
import { findUnknownFields } from "../src/server/unknown-fields";

const note = z.object({ id: z.string() });
const open = { access: "public", description: "x", summary: "x" } as const;
const hidden = { expose: false } as const;
const get = defineEndpoint({
	...open,
	agent: { effect: "read", expose: true },
	method: "GET",
	path: "/{id}",
	request: defineRequest({ params: note }),
	responses: { 200: defineResponse({ body: note, description: "One." }) },
});
const list = defineEndpoint({
	...open,
	agent: hidden,
	method: "GET",
	pagination: definePagination({
		limits: { default: 10, max: 20 },
		request: { cursor: "cursor", limit: "limit" },
		response: { items: "items", next: "next" },
		style: "cursor",
	}),
	path: "/",
	request: defineRequest({
		query: z.object({ cursor: z.string().optional() }),
	}),
	responses: {
		200: defineResponse({
			body: z.object({ items: z.array(z.string()), next: z.string() }),
			description: "A page.",
		}),
	},
});
const add = defineEndpoint({
	...open,
	agent: hidden,
	method: "POST",
	path: "/",
	request: defineRequest({ body: z.looseObject({ z: z.unknown() }) }),
	responses: { 204: defineResponse({ description: "Done." }) },
});
const watch = defineEndpoint({
	...open,
	agent: hidden,
	method: "GET",
	path: "/changes",
	responses: {},
	stream: defineStream({ events: { changed: note } }),
});
const charge = defineEndpoint({
	agent: hidden,
	description: "x",
	idempotency: "required",
	method: "POST",
	path: "/charges",
	request: defineRequest({ body: z.object({ status: z.number() }) }),
	responses: Object.fromEntries(
		[201, 400, 401, 403, 408, 409, 412, 422, 425, 429, 503].map((status) => [
			status,
			defineResponse({ body: note, description: "x" }),
		]),
	),
	summary: "x",
});

const api = defineApi({
	description: "x",
	groups: [
		defineEndpointGroup({
			description: "x",
			endpoints: { add, charge, get, list, watch },
			id: "admin",
			path: "/admin",
			title: "x",
		}),
	],
	title: "x",
	version: "1",
});

let charges = 0;
const create = createImplementer<object>()(api);
const server = implement(
	api,
	[
		create.handler("admin.get", ({ input, reply }) =>
			reply(200, { id: input.params.id }),
		),
		create.handler("admin.list", ({ reply }) =>
			reply(200, { items: [], next: "abc" }),
		),
		create.handler("admin.add", ({ reply }) => reply(204)),
		create.handler("admin.watch", ({ reply }) =>
			reply(200, async function* events() {}),
		),
		create.handler("admin.charge", ({ input, reply }) => {
			charges += 1;
			return reply(input.body.status, { id: String(charges) });
		}),
	],
	{
		createContext: () => ({}),
		idempotencyStore: createMemoryIdempotencyStore(),
		onError: (error) => {
			throw error;
		},
		resolveActor: () => ({ id: "1", type: "person" }),
	},
);

const send = async (path: string, init?: RequestInit): Promise<Response> =>
	await server.fetch(new Request(`http://api.test${path}`, init));

/** Ways of writing a path that two routers could read differently. */
const DISGUISES = [
	"/admin/1/",
	"//admin/1",
	"/admin//1",
	"/admin/1//",
	"/%61dmin/1",
	"/admin%2F1",
	"/ADMIN/1",
	"/admin;x/1",
	"/x/../admin/1",
	"/x/%2e%2e/admin/1",
	"/admin/./1",
	"/admin/1;x",
	"/admin/a%2Fb",
	"/admin\\1",
];

test("a path must match exactly", async () => {
	for (const path of ["/admin/1/", "//admin/1", "/admin//1", "/admin/"]) {
		expect([path, (await send(path)).status]).toEqual([path, 404]);
	}
	expect((await send("/admin/1")).status).toBe(200);
	expect((await send("/admin")).status).toBe(200);
	expect((await send("/%61dmin/1")).status).toBe(404);
});

test("no way of writing a path passes a guard of the application", async () => {
	for (const guard of ["/admin/:id", "/admin/*"]) {
		for (const strict of [true, false]) {
			const app = new Hono({ strict });
			app.use(guard, async (context) => context.text("guarded", 403));
			mountOnHono(app, server);
			for (const path of DISGUISES) {
				const response = await app.fetch(new Request(`http://api.test${path}`));
				// Refused by the guard, or no endpoint at all.
				expect([guard, path, [403, 404].includes(response.status)]).toEqual([
					guard,
					path,
					true,
				]);
			}
		}
	}
});

test("what Hono did not match is never served", async () => {
	const app = new Hono();
	mountOnHono(app, server);
	const ask = async (path: string, method = "GET") =>
		await app.fetch(new Request(`http://api.test${path}`, { method }));
	expect((await ask("/admin/1")).status).toBe(200);
	const wrong = await ask("/admin/1", "DELETE");
	expect([wrong.status, wrong.headers.get("allow")]).toEqual([
		405,
		"GET, HEAD",
	]);
	expect(server.unmatched(new Request("http://api.test/admin/1")).status).toBe(
		404,
	);
});

test("a next link cannot lead to another host", async () => {
	const response = await server.handle(
		server.endpoints.find(({ id }) => id === "admin.list") ??
			expect.unreachable(),
		new Request("https://api.example//elsewhere"),
		{},
	);
	expect(response.headers.get("link")).toBe('<?cursor=abc>; rel="next"');
});

test("HEAD answers as GET does, without the body", async () => {
	const got = await send("/admin/1");
	const head = await send("/admin/1", { method: "HEAD" });
	expect(head.status).toBe(200);
	expect(head.body).toBeNull();
	expect(head.headers.get("content-type")).toBe(
		got.headers.get("content-type"),
	);
	expect(head.headers.get("content-length")).toBe(
		String((await got.arrayBuffer()).byteLength),
	);
	const missing = await send("/nowhere", { method: "HEAD" });
	expect([missing.status, missing.body]).toEqual([404, null]);
	const stream = await send("/admin/changes", { method: "HEAD" });
	expect([stream.status, stream.headers.get("allow"), stream.body]).toEqual([
		405,
		"GET",
		null,
	]);
	const mock = await createMockFetch(api)(
		new Request("http://mock/admin/1", { method: "HEAD" }),
	);
	expect([mock.status, mock.body]).toEqual([200, null]);
});

test("HEAD works over a real server", async () => {
	const real = Bun.serve({
		fetch: (request) => server.fetch(request),
		port: 0,
	});
	try {
		const url = `http://localhost:${real.port}/admin/1`;
		const got = await (await fetch(url)).arrayBuffer();
		const head = await fetch(url, { method: "HEAD" });
		expect(head.status).toBe(200);
		expect(head.headers.get("content-length")).toBe(String(got.byteLength));
	} finally {
		await real.stop(true);
	}
});

test("an answer of the handler below 500 runs the action once", async () => {
	for (const [status, runs] of [
		[201, 1],
		[400, 1],
		[409, 1],
		[412, 1],
		[422, 1],
		[401, 2],
		[403, 2],
		[408, 2],
		[425, 2],
		[429, 2],
		[503, 2],
	] as const) {
		charges = 0;
		for (let attempt = 0; attempt < 2; attempt += 1) {
			const response = await send("/admin/charges", {
				body: JSON.stringify({ status }),
				headers: {
					"content-type": "application/json",
					"idempotency-key": `"${status}"`,
				},
				method: "POST",
			});
			expect(response.status).toBe(status);
		}
		expect([status, charges]).toEqual([status, runs]);
	}
});

test("JSON nested too deep answers 422", async () => {
	const post = async (depth: number) =>
		await send("/admin", {
			body: `{"z":${"[".repeat(depth)}"]}["${"]".repeat(depth)}}`,
			headers: { "content-type": "application/json" },
			method: "POST",
		});
	// Brackets inside text do not count.
	expect((await post(63)).status).toBe(204);
	for (const depth of [64, 100_000]) {
		const response = await post(depth);
		expect(response.status).toBe(422);
		expect(await response.json()).toMatchObject({
			code: "validationFailed",
			issues: [{ code: "too_deep", pointer: "/body" }],
		});
	}
});

test("a Last-Event-ID that is not ASCII arrives as it was sent", async () => {
	const seen: (string | undefined)[] = [];
	const stop = new AbortController();
	const real = Bun.serve({
		fetch: (request) =>
			createEventStream(
				async function* events({ lastEventId }) {
					seen.push(lastEventId);
					yield { data: seen.length, id: `évènement-€-${seen.length}` };
				},
				{ request },
			),
		port: 0,
	});
	try {
		for await (const _event of readEventStream(
			`http://localhost:${real.port}`,
			{ reconnectMs: 10, signal: stop.signal },
		)) {
			if (seen.length >= 2) {
				break;
			}
		}
	} finally {
		await real.stop(true);
	}
	expect(seen).toEqual([undefined, "évènement-€-1"]);
});

test("a tool call that fails tells the agent nothing about why", async () => {
	const errors: string[] = [];
	const mcp = createContractMcp(api, {
		call: async () => {
			throw new Error("postgres://admin:secret@10.0.0.5/db refused");
		},
		instructions: "x",
		name: "x",
		onError: (error) => errors.push(error.message),
	});
	const client = new Client({ name: "test", version: "1.0.0" });
	await client.connect(
		new StreamableHTTPClientTransport(new URL("http://test/mcp"), {
			fetch: async (url, init) => await mcp(new Request(String(url), init)),
		}),
	);
	const result = await client.callTool({
		arguments: { params: { id: "1" } },
		name: "admin_get",
	});
	expect(result.isError).toBe(true);
	expect(JSON.stringify(result.content)).not.toContain("secret");
	expect(errors).toEqual(["postgres://admin:secret@10.0.0.5/db refused"]);
	await client.close();
});

test("a server that cannot know its callers refuses to start", () => {
	const closed = defineApi({
		description: "x",
		groups: [
			defineEndpointGroup({
				description: "x",
				endpoints: {
					remove: defineEndpoint({
						agent: hidden,
						description: "x",
						method: "DELETE",
						path: "/",
						responses: { 204: defineResponse({ description: "Done." }) },
						summary: "x",
					}),
				},
				id: "notes",
				path: "/notes",
				title: "x",
			}),
		],
		title: "x",
		version: "1",
	});
	const handlers = [
		createImplementer<object>()(closed).handler("notes.remove", ({ reply }) =>
			reply(204),
		),
	] as const;
	const options = { createContext: () => ({}), onError: () => undefined };
	expect(() => implement(closed, handlers, options)).toThrow(
		/resolveActor.*authorize.*public.*allowAnyCaller: true/u,
	);
	for (const way of [
		{ allowAnyCaller: true },
		{ authorize: () => undefined },
		{ resolveActor: () => undefined },
	]) {
		expect(() =>
			implement(closed, handlers, { ...options, ...way }),
		).not.toThrow();
	}
});

test("unknown fields are found as deep as a body may go", () => {
	const schema = {
		$defs: {
			node: {
				additionalProperties: false,
				properties: { child: { $ref: "#/$defs/node" } },
				type: "object",
			},
		},
		$ref: "#/$defs/node",
	};
	let value: object = { extra: 1 };
	for (let depth = 0; depth < 62; depth += 1) {
		value = { child: value };
	}
	expect(findUnknownFields(schema, value, ["body"])).toHaveLength(1);
});

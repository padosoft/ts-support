import { describe, expect, expectTypeOf, test } from "bun:test";
import { Hono } from "hono";
import type { EndpointDescriptor, RequestOptions } from "../src/client/index";
import { ApiError, ConnectionError, ContractClient } from "../src/client/index";
import { createValidator } from "../src/client/validation";
import { mountOnHono } from "../src/server/hono";
import { createImplementer, implement } from "../src/server/index";
import { contract, edgeContract } from "./fixture";

interface Context {
	readonly user: string;
}

const api = createImplementer<Context>()(contract);

const listNotes = api.handler("notes.list", ({ context, input, reply }) =>
	reply(200, {
		items: [
			{
				id: context.user,
				text: `${input.query.limit}:${(input.query.tags ?? []).join("+")}`,
			},
		],
	}),
);

const updateNote = api.handler("notes.update", ({ fail, input, reply }) => {
	if (input.params.id === "missing") {
		return fail("noteNotFound", { details: { id: input.params.id } });
	}

	if (input.params.id === "crash") {
		throw new Error("secret detail");
	}

	return input.body.text === "same"
		? reply(204)
		: reply(200, { id: input.params.id, text: input.body.text });
});

const downloadNote = api.handler("notes.download", ({ input, reply }) =>
	reply(200, new Blob([`file ${input.params.id}`], { type: "text/plain" })),
);

const createTag = api.handler("notes.tags.create", ({ input, reply }) =>
	reply(201, input.body),
);

const failures: unknown[] = [];

const server = implement(
	contract,
	[listNotes, updateNote, downloadNote, createTag],
	{
		basePath: "/api/v1",
		authorize: () => undefined,
		createContext: () => ({ user: "ada" }),
		onError: (error) => {
			failures.push(error);
		},
	},
);

const app = new Hono();

mountOnHono(app, server);

const describeEndpoint = <Id extends string>(
	id: Id,
	rest: Omit<EndpointDescriptor, "id">,
): EndpointDescriptor & { readonly id: Id } => ({ ...rest, id });

const list = describeEndpoint("notes.list", {
	body: "empty",
	method: "GET",
	path: "/notes",
	responses: { 200: "json" },
});

const update = describeEndpoint("notes.update", {
	body: "json",
	method: "PUT",
	path: "/notes/{id}",
	responses: { 200: "json", 204: "empty" },
});

const download = describeEndpoint("notes.download", {
	body: "empty",
	method: "GET",
	path: "/notes/{id}/file",
	responses: { 200: "binary" },
});

const hosts = {
	fetch: async (request: Request) => await server.fetch(request),
	hono: async (request: Request) => await app.fetch(request),
};

for (const [name, send] of Object.entries(hosts)) {
	describe(`client and server through ${name}`, () => {
		const client = new ContractClient({
			baseUrl: "http://test/api/v1",
			fetch: send,
			validator: createValidator(contract, "both"),
		});

		test("sends lists and applies defaults", async () => {
			const one = await client.call<typeof contract, "notes.list">(list, {
				query: { tags: ["a"] },
			});
			expect(one.items).toEqual([{ id: "ada", text: "10:a" }]);

			const two = await client.call<typeof contract, "notes.list">(list, {
				query: { limit: 3, tags: ["a", "b"] },
			});

			expect(two.items[0]?.text).toBe("3:a+b");
		});

		test("tells statuses apart", async () => {
			const input = { body: { text: "same" }, params: { id: "a/b" } };
			const result = await client
				.call<typeof contract, "notes.update">(update, input)
				.safe();
			expect(result.ok && result.status).toBe(204);

			if (result.ok && result.status === 200) {
				expectTypeOf(result.data).toEqualTypeOf<{ id: string; text: string }>();
			}

			const changed = await client.call<typeof contract, "notes.update">(
				update,
				{
					...input,
					body: { text: "new" },
				},
			);

			expect(changed).toEqual({ id: "a/b", text: "new" });
		});

		test("gives typed errors", async () => {
			const { error } = await client
				.call<typeof contract, "notes.update">(update, {
					body: { text: "x" },
					params: { id: "missing" },
				})
				.safe();

			if (!(error instanceof ApiError && error.is("noteNotFound"))) {
				throw new Error("Expected noteNotFound.");
			}

			expect(error.problem.details).toEqual({ id: "missing" });
			expect(error.status).toBe(404);
		});

		test("hides unexpected failures from the caller and reports them", async () => {
			failures.length = 0;

			const call = client.call<typeof contract, "notes.update">(update, {
				body: { text: "x" },
				params: { id: "crash" },
			});

			const { error } = await call.safe();
			expect(error?.message).not.toContain("secret");
			expect(String(failures[0])).toContain("secret detail");
		});

		test("downloads files", async () => {
			const file = await client.call<typeof contract, "notes.download">(
				download,
				{
					params: { id: "7" },
				},
			);

			expect(await file.text()).toBe("file 7");
		});

		test("answers problems for bad requests", async () => {
			const put = async (body: string, type = "application/json") =>
				await send(
					new Request("http://test/api/v1/notes/1", {
						body,
						headers: { "content-type": type },
						method: "PUT",
					}),
				);

			expect(await (await put("{")).json()).toMatchObject({
				code: "invalidJson",
			});
			expect(await (await put("{}")).json()).toMatchObject({
				code: "validationFailed",
				issues: [{ path: "body.text" }],
			});
			expect((await put("x", "text/plain")).status).toBe(415);
			expect(
				(await put(JSON.stringify({ text: "x".repeat(1_100_000) }))).status,
			).toBe(413);
			const wrong = await send(
				new Request("http://test/api/v1/notes/1", { method: "DELETE" }),
			);
			expect([wrong.status, wrong.headers.get("allow")]).toEqual([405, "PUT"]);
			expect((await send(new Request("http://test/api/v1/nope"))).status).toBe(
				404,
			);
		});
	});
}

const edgeApi = createImplementer<object>()(edgeContract);
const edgeServer = implement(
	edgeContract,
	[
		edgeApi.handler("edge.anyTag", ({ reply }) =>
			reply(200, { ran: "anyTag" }),
		),
		edgeApi.handler("edge.archive", ({ reply }) =>
			reply(200, { ran: "archive" }),
		),
		edgeApi.handler("edge.clear", ({ reply }) => reply(200, { ran: "clear" })),
		edgeApi.handler("edge.measure", ({ input, reply }) =>
			reply(200, { size: input.body?.text ?? "" }),
		),
		edgeApi.handler("edge.remove", ({ reply }) =>
			reply(200, { ran: "remove" }),
		),
		edgeApi.handler("edge.upload", ({ input, reply }) =>
			reply(200, { ran: input.body.type }),
		),
	],
	{
		allowAnyCaller: true,
		createContext: () => ({}),
		onError: (error) => {
			throw error;
		},
	},
);
const edgeApp = new Hono();
mountOnHono(edgeApp, edgeServer);

const measure = describeEndpoint("edge.measure", {
	body: "json",
	method: "POST",
	path: "/edge",
	responses: { 200: "json" },
});

const edgeHosts = {
	fetch: async (request: Request) => await edgeServer.fetch(request),
	hono: async (request: Request) => await edgeApp.fetch(request),
};

for (const [name, send] of Object.entries(edgeHosts)) {
	describe(`edge cases through ${name}`, () => {
		const client = new ContractClient({ baseUrl: "http://test", fetch: send });

		test("a path parameter cannot reach another endpoint", async () => {
			const remove = describeEndpoint("edge.remove", {
				body: "empty",
				method: "DELETE",
				path: "/edge/{id}",
				responses: { 200: "json" },
			});
			const call = (id: string) =>
				client.call<typeof edgeContract, "edge.remove">(remove, {
					params: { id },
				});
			const one = await call(".").safe();
			const two = await call("..").safe();
			expect(String(one.error?.cause)).toContain('path parameter "id"');
			expect(String(two.error?.cause)).toContain('path parameter "id"');
			expect(await call("...")).toEqual({ ran: "remove" });
		});

		test("fixed segments win over parameters after a parameter", async () => {
			const archive = await send(new Request("http://test/edge/1/archive"));
			expect(await archive.json()).toEqual({ ran: "archive" });
			const other = await send(new Request("http://test/edge/1/other"));
			expect(await other.json()).toEqual({ ran: "anyTag" });
		});

		test("handlers give the input of the schema, clients get its output", async () => {
			const { size } = await client.call<typeof edgeContract, "edge.measure">(
				measure,
				{ body: { text: "four" } },
			);
			expectTypeOf(size).toEqualTypeOf<number>();
			expect(size).toBe(4);
		});

		test("the schema decides whether a body may be missing", async () => {
			const { request } = createValidator(edgeContract, "both");
			const strict = new ContractClient({
				baseUrl: "http://test",
				fetch: send,
				// Only requests: this response schema has a transform, so its output cannot be parsed again.
				validator: request ? { request } : {},
			});
			expect(
				await strict.call<typeof edgeContract, "edge.measure">(measure, {}),
			).toEqual({ size: 0 });
			const bare = await send(
				new Request("http://test/edge", { method: "POST" }),
			);
			expect(await bare.json()).toEqual({ size: 0 });
		});

		test("content types ignore case", async () => {
			const response = await send(
				new Request("http://test/edge", {
					body: '{"text":"ab"}',
					headers: { "content-type": "Application/JSON; charset=utf-8" },
					method: "POST",
				}),
			);
			expect(await response.json()).toEqual({ size: 2 });
		});

		test("files are sent with a type the endpoint accepts", async () => {
			const upload = describeEndpoint("edge.upload", {
				body: "binary",
				contentTypes: ["application/octet-stream", "image/png"],
				method: "PUT",
				path: "/edge",
				responses: { 200: "json" },
			});
			const sendFile = async (type: string) =>
				await client.call<typeof edgeContract, "edge.upload">(upload, {
					body: new Blob(["x"], { type }),
				});
			expect(await sendFile("application/pdf")).toEqual({
				ran: "application/octet-stream",
			});
			expect(await sendFile("image/png")).toEqual({ ran: "image/png" });
			expect(await sendFile("")).toEqual({ ran: "application/octet-stream" });
		});
	});
}

test("a missing body that is required is a validation problem", async () => {
	const response = await server.fetch(
		new Request("http://test/api/v1/notes/1", { method: "PUT" }),
	);
	expect(await response.json()).toMatchObject({
		code: "validationFailed",
		issues: [{ path: "body" }],
	});
});

/** Answers with headers at once, and with a body that never arrives. */
const answerSlowly = async (request: Request): Promise<Response> =>
	new Response(
		new ReadableStream({
			start: (controller) => {
				request.signal.addEventListener("abort", () =>
					controller.error(request.signal.reason),
				);
			},
		}),
		{ headers: { "content-type": "application/json" } },
	);

describe("client", () => {
	test("aborting ends the wait between attempts", async () => {
		let attempts = 0;
		const client = new ContractClient({
			baseUrl: "http://test",
			fetch: async () => {
				attempts += 1;
				throw new TypeError("offline");
			},
		});
		const start = performance.now();
		const { error } = await client
			.call<typeof contract, "notes.list">(
				list,
				{},
				{ signal: AbortSignal.timeout(20) },
			)
			.safe();
		expect(error).toMatchObject({ reason: "aborted" });
		expect(attempts).toBe(1);
		// The first wait alone lasts 200 ms.
		expect(performance.now() - start).toBeLessThan(150);
	});

	test("says why the body did not arrive", async () => {
		const client = new ContractClient({
			baseUrl: "http://test",
			fetch: answerSlowly,
		});
		const read = async (options: RequestOptions) =>
			await client
				.call<typeof contract, "notes.list">(list, {}, options)
				.safe();
		const late = await read({ timeoutMs: 20 });
		expect(late.error).toMatchObject({ reason: "timeout" });
		const stopped = await read({ signal: AbortSignal.timeout(20) });
		expect(stopped.error).toMatchObject({ reason: "aborted" });
	});

	test("safe() keeps the original failure when a hook throws", async () => {
		const client = new ContractClient({
			baseUrl: "http://test",
			fetch: async () => new Response("<html>", { status: 502 }),
			retries: 0,
		});
		const seen: string[] = [];
		client.use({
			name: "broken",
			onError: () => {
				throw new Error("hook");
			},
		});
		client.use({
			name: "log",
			onError: ({ error }) => {
				seen.push(error.message);
			},
		});
		const { error } = await client
			.call<typeof contract, "notes.list">(list, {})
			.safe();
		expect(error).toMatchObject({
			cause: "Status 502",
			reason: "unexpectedAnswer",
		});
		expect(seen).toHaveLength(1);
	});

	test("retries reads, never writes", async () => {
		let attempts = 0;

		const client = new ContractClient({
			baseUrl: "http://test",
			fetch: async () => {
				attempts += 1;
				throw new TypeError("offline");
			},
			retries: 1,
		});

		const read = await client
			.call<typeof contract, "notes.list">(list, {})
			.safe();
		expect(read.error).toBeInstanceOf(ConnectionError);
		expect(attempts).toBe(2);
		await client
			.call<typeof contract, "notes.update">(update, {
				body: { text: "x" },
				params: { id: "1" },
			})
			.safe();
		expect(attempts).toBe(3);
	});

	test("runs middleware in order, once per name", async () => {
		const seen: string[] = [];
		const client = new ContractClient({
			baseUrl: "http://test/api/v1",
			fetch: hosts.fetch,
		});

		const remove = client.use({
			name: "trace",
			onRequest: () => {
				seen.push("request");
			},
			onResponse: () => {
				seen.push("response");
			},
		});

		expect(() => client.use({ name: "trace" })).toThrow("twice");
		await client.call<typeof contract, "notes.list">(list, {});
		remove();
		await client.call<typeof contract, "notes.list">(list, {});
		expect(seen).toEqual(["request", "response"]);
	});

	test("reports a timeout as such", async () => {
		const client = new ContractClient({
			baseUrl: "http://test",
			fetch: async (request) =>
				await new Promise((_resolve, reject) => {
					request.signal.addEventListener("abort", () =>
						reject(request.signal.reason),
					);
				}),
			timeoutMs: 20,
		});

		const { error } = await client
			.call<typeof contract, "notes.list">(list, {})
			.safe();
		expect(error).toMatchObject({ reason: "timeout" });
	});
});

describe("implement", () => {
	test("a missing handler is a type error and fails at start", () => {
		const options = { createContext: () => ({ user: "x" }), onError: () => {} };
		// @ts-expect-error notes.update, notes.download and notes.tags.create have no handler
		expect(() => implement(contract, [listNotes], options)).toThrow(
			"Expected a handler",
		);
	});

	test("replies must match the contract", () => {
		// @ts-expect-error 201 is not declared by the endpoint
		api.handler("notes.list", ({ reply }) => reply(201, { items: [] }));
		// @ts-expect-error items must be a list
		api.handler("notes.list", ({ reply }) => reply(200, { items: "none" }));
		// @ts-expect-error the error is not declared by the endpoint
		api.handler("notes.list", ({ fail }) => fail("noteNotFound"));
	});
});

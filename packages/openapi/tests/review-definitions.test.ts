import { expect, expectTypeOf, test } from "bun:test";
import { z } from "zod";

import { createOpenApiDocument } from "../src/document/index";
import {
	defineAgentApproval,
	defineApi,
	defineBinary,
	defineConventions,
	defineEndpoint,
	defineEndpointGroup,
	defineError,
	defineEvent,
	defineExample,
	defineOperation,
	definePagination,
	defineQuery,
	defineRequest,
	defineResponse,
	defineStream,
	defineWebhook,
	type Endpoint,
	type EndpointGroup,
	type EndpointInfo,
	getEndpointInfo,
} from "../src/index";
import { buildApiModel } from "../src/model/index";
import {
	createImplementer,
	createMemoryIdempotencyStore,
	implement,
} from "../src/server/index";

const ok = defineResponse({ description: "Done." });
const base = {
	agent: { expose: false },
	description: "x",
	method: "POST",
	path: "/",
	responses: { 204: ok },
	summary: "x",
} as const;
const group = <
	const Id extends string,
	const Endpoints extends Record<string, Endpoint>,
>(
	id: Id,
	endpoints: Endpoints,
	path: `/${string}` = `/${id}`,
) =>
	defineEndpointGroup({
		description: "x",
		endpoints,
		id,
		path,
		title: "x",
	});
const apiOf = <const Groups extends readonly EndpointGroup[]>(
	...groups: Groups
) => defineApi({ description: "x", groups, title: "x", version: "1" });
const one = <const Endpoints extends Record<string, Endpoint>>(
	endpoints: Endpoints,
	path?: `/${string}`,
) => group("n", endpoints, path);

/** Runs a definition that the types refuse, as code without types would. */
const loose =
	(define: unknown, ...args: readonly unknown[]) =>
	// SAFETY: every define function takes objects.
	() =>
		(define as (...values: readonly unknown[]) => unknown)(...args);

test("a misspelled key is refused with the nearest right name", () => {
	const wrong: readonly [() => unknown, string, string][] = [
		[loose(defineEndpoint, { ...base, scope: ["a"] }), "scope", "scopes"],
		[loose(defineEndpoint, { ...base, actor: [] }), "actor", "actors"],
		[
			loose(defineEndpoint, { ...base, agent: { expose: false, reson: "" } }),
			"reson",
			"reason",
		],
		[
			loose(defineEndpoint, {
				...base,
				deprecated: {
					reason: "x",
					replacement: "x",
					since: "2026-01-01",
					sunsett: "",
				},
			}),
			"sunsett",
			"sunset",
		],
		[
			loose(defineEndpoint, { ...base, allow: [{ code: "x", reson: "x" }] }),
			"reson",
			"reason",
		],
		[loose(defineResponse, { bodi: 1, description: "x" }), "bodi", "body"],
		[loose(defineRequest, { bdy: 1 }), "bdy", "body"],
		[
			loose(defineError, {
				code: "x",
				description: "x",
				resolution: "x",
				status: 400,
				detail: 1,
			}),
			"detail",
			"details",
		],
		[
			loose(defineEndpointGroup, {
				description: "x",
				endpoints: {},
				id: "n",
				path: "/n",
				scope: [],
				title: "x",
			}),
			"scope",
			"scopes",
		],
		[
			loose(defineApi, {
				convention: 1,
				description: "x",
				groups: [],
				title: "x",
				version: "1",
			}),
			"convention",
			"conventions",
		],
		[loose(defineConventions, { codecase: 1 }), "codecase", "codeCase"],
		[
			loose(defineBinary, { contentTypes: ["a/b"], maxbytes: 1 }),
			"maxbytes",
			"maxBytes",
		],
		[loose(defineOperation, { results: 1 }), "results", "result"],
		[loose(defineStream, { events: {}, event: 1 }), "event", "events"],
		[
			loose(definePagination, {
				request: { cursor: "c", limit: "l" },
				response: { items: "i", nxt: "n" },
				style: "cursor",
			}),
			"nxt",
			"next",
		],
		[
			loose(definePagination, {
				items: "i",
				limit: "l",
				offset: "o",
				totl: "t",
			}),
			"totl",
			"total",
		],
		[loose(defineEvent, { touche: [] }), "touche", "touches"],
		[loose(defineWebhook, { descripton: "" }), "descripton", "description"],
		[
			loose(defineAgentApproval, {
				body: z.object({}),
				follow: {
					approved: "a",
					operation: "o",
					pending: "p",
					status: "s",
					state: "",
				},
			}),
			"state",
			"status",
		],
		[loose(defineExample, z.string(), { nme: "x" }), "nme", "name"],
		[loose(defineQuery, z.object({}), { array: [] }), "array", "arrays"],
	];
	for (const [define, found, right] of wrong) {
		expect(define).toThrow(
			new RegExp(`Unknown key "${found}".*Did you mean "${right}"\\?`, "u"),
		);
	}

	// No key of a read agent is near `describe`.
	expect(
		loose(defineEndpoint, {
			...base,
			agent: { describe: "", effect: "read", expose: true },
		}),
	).toThrow(/Unknown key "describe".*The keys are /u);

	const api = apiOf(one({ a: defineEndpoint(base) }));
	const handlers = [
		createImplementer<object>()(api).handler("n.a", ({ reply }) => reply(204)),
	];
	const options = {
		allowAnyCaller: true,
		createContext: () => ({}),
		onError: () => undefined,
	};
	expect(loose(implement, api, handlers, { ...options, polcy: 1 })).toThrow(
		'Did you mean "policy"?',
	);
	expect(loose(createOpenApiDocument, api, { securitySchema: {} })).toThrow(
		'Did you mean "securitySchemes"?',
	);
	expect(
		loose(createOpenApiDocument, api, { servers: [{ url: "/", uri: "" }] }),
	).toThrow('Unknown key "uri"');
});

test("the types refuse a misspelled key too", () => {
	// Never called: each line must fail to compile.
	const refused = (): void => {
		// @ts-expect-error unknown key
		defineEndpoint({ ...base, scope: ["a"] });
		// @ts-expect-error unknown key
		defineEndpoint({ ...base, agent: { expose: false, reson: "" } });
		// @ts-expect-error unknown key
		defineResponse({ bodi: z.string(), description: "x" });
		// @ts-expect-error unknown key
		defineRequest({ bdy: z.string() });
		defineEndpointGroup({
			description: "x",
			endpoints: {},
			id: "n",
			path: "/n",
			// @ts-expect-error unknown key
			scope: [],
			title: "x",
		});
		defineApi({
			// @ts-expect-error unknown key
			convention: 1,
			description: "x",
			groups: [],
			title: "x",
			version: "1",
		});
		defineError({
			code: "x",
			description: "x",
			// @ts-expect-error unknown key
			detail: 1,
			resolution: "x",
			status: 400,
		});
		// @ts-expect-error unknown key
		defineConventions({ codecase: "snake_case" });
		// @ts-expect-error unknown key
		defineStream({ event: 1, events: {} });
		definePagination({
			items: "i",
			limit: "l",
			offset: "o",
			total: "t",
			// @ts-expect-error unknown key
			totl: "t",
		});
		// @ts-expect-error unknown key
		defineOperation({ result: z.string(), results: 1 });
	};
	expect(refused).toBeFunction();
});

test("defineApi refuses what two places claim", () => {
	const get = defineEndpoint({ ...base, method: "GET" });
	const withId = (name: string, method: "DELETE" | "GET") =>
		defineEndpoint({
			...base,
			method,
			path: `/{${name}}` as "/{id}",
			request: defineRequest({
				params: z.object({ [name]: z.string() }) as unknown as z.ZodObject<{
					id: z.ZodString;
				}>,
			}),
		});
	expect(() => apiOf(one({ a: get }), one({ a: get }, "/m"))).toThrow(
		/group id "n".*\/n.*\/m/u,
	);
	expect(() => apiOf(one({ a: get, b: get }))).toThrow(
		/GET \/n.*"n\.a".*"n\.b"/u,
	);
	expect(() =>
		apiOf(one({ a: withId("id", "GET"), b: withId("noteId", "DELETE") })),
	).toThrow(/"n\.a".*\/n\/\{id\}.*"n\.b".*\/n\/\{noteId\}/u);
	const named = defineEndpoint({
		...base,
		responses: {
			200: defineResponse({
				body: z.object({
					u: z.object({ a: z.string() }).meta({ id: "User profile/v2" }),
				}),
				description: "x",
			}),
		},
	});
	const api = apiOf(one({ a: named }));
	expect(() => buildApiModel(api)).toThrow(/"User profile\/v2".*"n\.a"/u);
});

test("a base path with a final slash, or only a slash, means what it says", async () => {
	const api = apiOf(one({ a: defineEndpoint({ ...base, method: "GET" }) }));
	const handlers = [
		createImplementer<object>()(api).handler("n.a", ({ reply }) => reply(204)),
	] as const;
	for (const [basePath, path] of [
		["/", "/n"],
		["/api/", "/api/n"],
		["/api//", "/api/n"],
	] as const) {
		const server = implement(api, handlers, {
			allowAnyCaller: true,
			basePath,
			createContext: () => ({}),
			onError: () => undefined,
		});
		const response = await server.fetch(new Request(`http://x.test${path}`));
		expect([basePath, response.status]).toEqual([basePath, 204]);
	}
});

test("a public endpoint has no concurrency, and a time names its zone", () => {
	expect(
		loose(defineEndpoint, {
			...base,
			access: "public",
			concurrency: "if_match",
		}),
	).toThrow("public endpoint");
	const deprecated = (since: string, sunset?: string) =>
		loose(defineEndpoint, {
			...base,
			deprecated: { reason: "x", replacement: "x", since, sunset },
		});
	expect(deprecated("2026-03-01T00:00:00")).toThrow("since");
	expect(deprecated("2026-03-01", "2026-04-01T10:00:00")).toThrow("sunset");
	expect(deprecated("2026-03-01", "2026-04-01T10:00:00+02:00")).not.toThrow();
});

test("the model is the same from run to run, with defaults made by functions", () => {
	const api = apiOf(
		one({
			a: defineEndpoint({
				...base,
				request: defineRequest({
					body: z.object({
						at: z.string().default(() => new Date().toISOString()),
						id: z.string().default(() => crypto.randomUUID()),
						kept: z.string().default("same"),
					}),
				}),
			}),
		}),
	);
	const [first, second] = [buildApiModel(api), buildApiModel(api)];
	expect(first).toEqual(second);
	const text = JSON.stringify(first);
	expect(text).toContain('"default":"same"');
	expect(text).not.toMatch(/"default":"\d{4}-/u);
});

test("the document says who may call, as the server does", () => {
	const read = (extra: object) =>
		defineEndpoint({
			...base,
			method: "GET",
			...extra,
		} as unknown as typeof base);
	const api = apiOf(
		one({
			agents: read({ agent: { effect: "read", expose: true }, path: "/a" }),
			open: read({
				access: "public",
				agent: { effect: "read", expose: true },
				path: "/o",
			}),
			openNoAgents: read({ access: "public", path: "/p" }),
			scoped: read({
				agent: { effect: "read", expose: true },
				path: "/s",
				scopes: ["a:b"],
			}),
			secret: read({ path: "/h" }),
		}),
	);
	const facts = (document: ReturnType<typeof createOpenApiDocument>) =>
		Object.fromEntries(
			Object.values(document.paths).map(({ get }) => [
				get?.["operationId"],
				[
					get?.["security"],
					Object.keys(get?.["responses"] as object).filter(
						(status) => status === "401" || status === "403",
					),
				],
			]),
		);
	const given = createOpenApiDocument(api, {
		securitySchemes: { token: { scheme: "bearer", type: "http" } },
	});
	expect(facts(given)).toEqual({
		"n.agents": [[{ token: [] }], ["401", "403"]],
		"n.open": [[], []],
		"n.openNoAgents": [[], ["403"]],
		"n.scoped": [[{ token: ["a:b"] }], ["401", "403"]],
		"n.secret": [[{ token: [] }], ["401", "403"]],
	});
	const none = createOpenApiDocument(api);
	expect(facts(none)["n.secret"]).toEqual([[{ signIn: [] }], ["401", "403"]]);
	expect(facts(none)["n.open"]).toEqual([[], []]);
	expect(none.components["securitySchemes"]).toMatchObject({
		signIn: { in: "header", name: "Authorization", type: "apiKey" },
	});
});

test("the document has the declared response headers and cookies", () => {
	const api = apiOf(
		one({
			a: defineEndpoint({
				...base,
				responses: {
					200: defineResponse({
						cookies: z.object({ sid: z.string() }),
						description: "x",
						headers: z.object({
							etag: z.string().describe("Version."),
							"x-total": z.string().optional(),
						}),
					}),
				},
			}),
		}),
	);
	const [path] = Object.values(createOpenApiDocument(api).paths);
	expect(path?.["post"]?.["responses"]).toMatchObject({
		200: {
			headers: {
				etag: {
					description: "Version.",
					required: true,
					schema: { type: "string" },
				},
				"Set-Cookie": {
					description: "Sets the cookies: sid.",
					schema: { type: "string" },
				},
				"x-total": { required: false, schema: { type: "string" } },
			},
		},
	});
});

test("the types of errors have those that fields of the endpoint add", () => {
	const api = defineApi({
		conventions: defineConventions({ codeCase: "snake_case" }),
		description: "x",
		groups: [
			defineEndpointGroup({
				description: "x",
				endpoints: {
					a: defineEndpoint({
						...base,
						concurrency: "if_match",
						idempotency: "required",
					}),
					events: defineEndpoint({
						...base,
						method: "GET",
						path: "/events",
						responses: {},
						stream: defineStream({ events: { x: z.string() } }),
					}),
				},
				id: "n",
				path: "/n",
				title: "x",
			}),
		],
		title: "x",
		version: "1",
	});
	type A = EndpointInfo<typeof api, "n.a">["error"];
	expectTypeOf<keyof A>().toEqualTypeOf<
		| "forbidden"
		| "idempotency_in_progress"
		| "idempotency_key_missing"
		| "idempotency_key_reused"
		| "precondition_failed"
		| "precondition_required"
		| "unauthorized"
	>();
	expectTypeOf<
		keyof EndpointInfo<typeof api, "n.events">["error"]
	>().toEqualTypeOf<"forbidden" | "position_expired" | "unauthorized">();
	for (const id of ["n.a", "n.events"] as const) {
		expect(Object.keys(getEndpointInfo(api, id).error)).toContain(
			id === "n.a" ? "precondition_failed" : "position_expired",
		);
	}
});

test("a key is the same request only with the same headers and cookies", async () => {
	const api = apiOf(
		one({
			a: defineEndpoint({
				...base,
				idempotency: "required",
				request: defineRequest({
					cookies: z.object({ org: z.string().optional() }),
					headers: z.object({ "x-account": z.string().optional() }),
				}),
			}),
		}),
	);
	const server = implement(
		api,
		[
			createImplementer<object>()(api).handler("n.a", ({ reply }) =>
				reply(204),
			),
		],
		{
			createContext: () => ({}),
			idempotencyStore: createMemoryIdempotencyStore(),
			onError: () => undefined,
			resolveActor: () => ({ id: "1", type: "person" }),
		},
	);
	const send = async (headers: Record<string, string>) =>
		(
			await server.fetch(
				new Request("http://x.test/n", {
					headers: { "idempotency-key": '"k"', ...headers },
					method: "POST",
				}),
			)
		).status;
	expect(await send({ cookie: "org=1", "x-account": "a" })).toBe(204);
	// What is not declared does not count.
	expect(
		await send({ cookie: "org=1; t=2", "x-account": "a", "x-trace": "9" }),
	).toBe(204);
	expect(await send({ cookie: "org=1", "x-account": "b" })).toBe(422);
	expect(await send({ cookie: "org=2", "x-account": "a" })).toBe(422);
});

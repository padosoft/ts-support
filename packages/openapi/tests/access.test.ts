import { expect, expectTypeOf, test } from "bun:test";
import { z } from "zod";

import { createOpenApiDocument } from "../src/document/index";
import {
	defineApi,
	defineConventions,
	defineEndpoint,
	defineEndpointGroup,
	defineRequest,
	defineResponse,
	type EndpointId,
	type EndpointInfo,
	getEndpointInfo,
	listEndpoints,
} from "../src/index";
import {
	type Actor,
	createImplementer,
	implement,
	type ServerOptions,
} from "../src/server/index";

const base = {
	description: "x",
	method: "GET",
	responses: { 204: defineResponse({ description: "Done." }) },
	summary: "x",
} as const;
const reads = { effect: "read", expose: true } as const;
const health = defineEndpoint({
	...base,
	access: "public",
	agent: reads,
	path: "/health",
});
const login = defineEndpoint({
	...base,
	access: "public",
	agent: { expose: false },
	path: "/login",
});
const me = defineEndpoint({ ...base, agent: reads, path: "/me" });
const notes = defineEndpoint({
	...base,
	agent: reads,
	path: "/notes",
	scopes: ["notes:read", "notes:write"],
});
const people = defineEndpoint({
	...base,
	actors: ["person"],
	agent: { expose: false },
	path: "/people",
});
const group = defineEndpointGroup({
	description: "x",
	endpoints: { health, login, me, notes, people },
	id: "all",
	path: "/all",
	title: "x",
});
const api = defineApi({
	description: "x",
	groups: [group],
	title: 'Notes "beta" €',
	version: "1",
});

const create = createImplementer<object>()(api);
const handlers = [
	create.handler("all.health", ({ reply }) => reply(204)),
	create.handler("all.login", ({ reply }) => reply(204)),
	create.handler("all.me", ({ reply }) => reply(204)),
	create.handler("all.notes", ({ reply }) => reply(204)),
	create.handler("all.people", ({ reply }) => reply(204)),
] as const;

/** `x-actor: agent;scope,scope` names the caller. */
const resolveActor = ({
	request,
}: {
	readonly request: Request;
}): Actor | undefined => {
	const [type, scopes] = (request.headers.get("x-actor") ?? "").split(";");
	return type === "agent" || type === "person"
		? {
				id: "1",
				type,
				...(scopes === undefined ? undefined : { scopes: scopes.split(",") }),
			}
		: undefined;
};

const serve = (options: Partial<ServerOptions<object, unknown>> = {}) => {
	const server = implement(api, handlers, {
		createContext: () => ({}),
		onError: (error) => {
			throw error;
		},
		resolveActor,
		...options,
	});
	return async (path: string, headers: Record<string, string> = {}) =>
		await server.fetch(new Request(`http://api.test/all${path}`, { headers }));
};
const bearer = { token: { scheme: "bearer", type: "http" } };

test("every endpoint that is not public needs a signed-in caller", async () => {
	const send = serve();
	for (const path of ["/me", "/notes", "/people"]) {
		const response = await send(path);
		expect(response.status).toBe(401);
		expect(response.headers.get("www-authenticate")).toBeNull();
	}
	expect((await send("/health")).status).toBe(204);
	expect((await send("/login")).status).toBe(204);
	expect((await send("/me", { "x-actor": "person" })).status).toBe(204);
});

test("every scope is needed, and the missing ones are named", async () => {
	const send = serve();
	for (const [actor, missing] of [
		["person", "notes:read notes:write"],
		["person;notes:read", "notes:write"],
	] as const) {
		const response = await send("/notes", { "x-actor": actor });
		expect(response.status).toBe(403);
		expect(await response.json()).toMatchObject({
			code: "forbidden",
			detail: `Missing scopes: ${missing}.`,
		});
	}
	const all = { "x-actor": "agent;notes:write,notes:read,other" };
	expect((await send("/notes", all)).status).toBe(204);
});

test("hidden public endpoints still refuse agents", async () => {
	const send = serve();
	expect((await send("/login", { "x-actor": "agent" })).status).toBe(403);
	expect((await send("/health", { "x-actor": "agent" })).status).toBe(204);
});

test("refusals follow RFC 6750 where a bearer or OAuth scheme is declared", async () => {
	const realm = 'Bearer realm="Notes beta "';
	const send = serve({ securitySchemes: bearer });
	expect((await send("/me")).headers.get("www-authenticate")).toBe(realm);
	const bad = await send("/me", { authorization: "Bearer expired" });
	expect(bad.headers.get("www-authenticate")).toBe(
		`${realm}, error="invalid_token"`,
	);
	const short = await send("/notes", { "x-actor": "person;notes:read" });
	expect(short.headers.get("www-authenticate")).toBe(
		`${realm}, error="insufficient_scope", scope="notes:read notes:write"`,
	);
	const oauth = serve({ securitySchemes: { sso: { type: "oauth2" } } });
	expect((await oauth("/me")).headers.get("www-authenticate")).toBe(realm);
	const key = serve({
		securitySchemes: { key: { in: "header", name: "x-key", type: "apiKey" } },
	});
	expect((await key("/me")).headers.get("www-authenticate")).toBeNull();
});

test("without resolveActor, scopes need authorize, which keeps working alone", async () => {
	const options = {
		createContext: () => ({}),
		onError: () => undefined,
	};
	const scoped = defineApi({
		description: "x",
		groups: [
			defineEndpointGroup({
				description: "x",
				endpoints: { me, notes },
				id: "all",
				path: "/all",
				title: "x",
			}),
		],
		title: "x",
		version: "1",
	});
	const two = createImplementer<object>()(scoped);
	const own = [
		two.handler("all.me", ({ reply }) => reply(204)),
		two.handler("all.notes", ({ reply }) => reply(204)),
	] as const;
	expect(() => implement(scoped, own, options)).toThrow("resolveActor");
	const server = implement(scoped, own, {
		...options,
		authorize: () => undefined,
	});
	for (const path of ["/all/me", "/all/notes"]) {
		const response = await server.fetch(new Request(`http://api.test${path}`));
		expect(response.status).toBe(204);
	}
});

test("a public endpoint cannot also say who may call it", () => {
	const open = { ...base, access: "public", path: "/x" } as const;
	expect(() =>
		// @ts-expect-error scopes
		defineEndpoint({ ...open, agent: reads, scopes: ["a"] }),
	).toThrow("public");
	expect(() =>
		// @ts-expect-error actors
		defineEndpoint({ ...open, actors: ["agent"], agent: reads }),
	).toThrow("public");
	expect(() =>
		// @ts-expect-error idempotency
		defineEndpoint({ ...open, agent: reads, idempotency: "optional" }),
	).toThrow("public");
	for (const effect of ["write", "propose"] as const) {
		expect(() =>
			// @ts-expect-error an agent that writes
			defineEndpoint({ ...open, agent: { effect, expose: true } }),
		).toThrow("public");
	}
	const inside = defineEndpointGroup({
		description: "x",
		endpoints: { health },
		id: "all",
		path: "/all",
		scopes: ["a"],
		title: "x",
	});
	expect(() => listEndpoints(inside)).toThrow("public");
});

test("401 and 403 are listed where the definition says who may call", () => {
	expect(getEndpointInfo(api, "all.health").access).toBe("public");
	expect(getEndpointInfo(api, "all.me").access).toBeUndefined();
	expect(Object.keys(getEndpointInfo(api, "all.people").error)).toEqual([
		"unauthorized",
		"forbidden",
	]);
	expect(Object.keys(getEndpointInfo(api, "all.me").error)).toEqual([
		"unauthorized",
		"forbidden",
	]);
	// Public, but agents are kept out, and the server says so with 403.
	expect(Object.keys(getEndpointInfo(api, "all.login").error)).toEqual([
		"forbidden",
	]);
	expectTypeOf<
		keyof EndpointInfo<typeof api, "all.people">["error"]
	>().toEqualTypeOf<"forbidden" | "unauthorized">();
	expectTypeOf<
		keyof EndpointInfo<typeof api, "all.notes">["error"]
	>().toEqualTypeOf<"forbidden" | "unauthorized">();
});

test("a public endpoint has an empty security requirement", () => {
	const document = createOpenApiDocument(api, { securitySchemes: bearer });
	expect(document.paths["/all/health"]?.["get"]).toMatchObject({
		security: [],
	});
	expect(document.paths["/all/me"]?.["get"]).toMatchObject({
		security: Object.keys(bearer).map((name) => ({ [name]: [] })),
	});
});

test("public endpoints take a request like any other", () => {
	const search = defineEndpoint({
		...base,
		access: "public",
		agent: reads,
		path: "/{id}",
		request: defineRequest({ params: z.object({ id: z.string() }) }),
	});
	expect(search.def.access).toBe("public");
});

const scopedGroup = defineEndpointGroup({
	description: "x",
	endpoints: { me },
	id: "inner",
	path: "/inner",
	title: "x",
});
const conventional = defineApi({
	conventions: defineConventions({ codeCase: "snake_case" }),
	description: "x",
	groups: [
		group,
		defineEndpointGroup({
			description: "x",
			endpoints: {},
			groups: [scopedGroup],
			id: "outer",
			path: "/outer",
			scopes: ["read"],
			title: "x",
		}),
	],
	title: "x",
	version: "1",
});

test("with conventions, every refusal an endpoint can give is listed", () => {
	const listed = Object.fromEntries(
		listEndpoints(conventional).map(({ error, id }) => [
			id,
			Object.keys(error),
		]),
	);
	expect(listed).toEqual({
		"all.health": [],
		"all.login": ["forbidden"],
		"all.me": ["unauthorized", "forbidden"],
		"all.notes": ["unauthorized", "forbidden"],
		"all.people": ["unauthorized", "forbidden"],
		// Scopes of a group count, however far up.
		"outer.inner.me": ["unauthorized", "forbidden"],
	});

	type Errors<Id extends EndpointId<typeof conventional>> = keyof EndpointInfo<
		typeof conventional,
		Id
	>["error"];
	expectTypeOf<Errors<"all.health">>().toEqualTypeOf<never>();
	expectTypeOf<Errors<"all.me">>().toEqualTypeOf<
		"forbidden" | "unauthorized"
	>();
	expectTypeOf<Errors<"all.notes">>().toEqualTypeOf<
		"forbidden" | "unauthorized"
	>();
	expectTypeOf<Errors<"outer.inner.me">>().toEqualTypeOf<
		"forbidden" | "unauthorized"
	>();

	const { paths } = createOpenApiDocument(conventional);
	const statuses = (path: string): string[] => {
		// SAFETY: every operation of a document has responses.
		const operation = paths[path]?.["get"] as
			| { readonly responses: object }
			| undefined;
		return Object.keys(operation?.responses ?? {}).filter(
			(status) => status === "401" || status === "403",
		);
	};
	expect(statuses("/all/health")).toEqual([]);
	expect(statuses("/all/me")).toEqual(["401", "403"]);
	expect(statuses("/all/notes")).toEqual(["401", "403"]);
});

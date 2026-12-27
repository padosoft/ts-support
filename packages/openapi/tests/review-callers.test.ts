import { expect, test } from "bun:test";
import { z } from "zod";

import { createOpenApiDocument } from "../src/document/index";
import {
	type AgentPolicy,
	defineApi,
	defineEndpoint,
	defineEndpointGroup,
	definePagination,
	defineRequest,
	defineResponse,
	type EndpointInfo,
} from "../src/index";
import { listEndpoints } from "../src/internal";
import {
	createMemoryIdempotencyStore,
	type Handler,
	implement,
} from "../src/server/index";

const shared = { description: "x", summary: "x" } as const;
const hidden = { expose: false } as const;
const ok = defineResponse({ body: z.string(), description: "x" });

const apiOf = <const Endpoints extends Parameters<typeof group>[0]>(
	endpoints: Endpoints,
) =>
	defineApi({
		description: "x",
		groups: [group(endpoints)],
		title: "x",
		version: "1",
	});

const group = <
	const Endpoints extends Readonly<
		Record<string, ReturnType<typeof defineEndpoint>>
	>,
>(
	endpoints: Endpoints,
) =>
	defineEndpointGroup({
		description: "x",
		endpoints,
		id: "g",
		path: "/g",
		title: "x",
	});

const person = () => ({ id: "1", type: "person" as const });

const serveWith = (
	part: "cookies" | "headers",
	schema: z.ZodType,
): ((value: string) => Promise<number>) => {
	const api = apiOf({
		a: defineEndpoint({
			...shared,
			agent: hidden,
			idempotency: "required",
			method: "POST",
			path: "/",
			request: defineRequest(
				part === "headers" ? { headers: schema } : { cookies: schema },
			),
			responses: { 200: ok },
		}),
	});
	const run: Handler<"g.a", object> = {
		id: "g.a",
		run: ({ reply }: { reply: (status: 200, body: string) => never }) =>
			reply(200, "done"),
	} as never;
	const server = implement(api, [run] as never, {
		createContext: () => ({}),
		idempotencyStore: createMemoryIdempotencyStore(),
		onError: () => {},
		resolveActor: person,
	});

	return async (value) => {
		const sent =
			part === "headers"
				? { "x-account": value }
				: { cookie: `account=${value}` };
		const answer = await server.fetch(
			new Request("http://x/g", {
				headers: { "idempotency-key": "k", ...sent },
				method: "POST",
			}),
		);
		return answer.status;
	};
};

test.each(["headers", "cookies"] as const)(
	"%s declared through unions, intersections and references are part of a request",
	async (part) => {
		const name = part === "headers" ? "x-account" : "account";
		const account = z.object({ [name]: z.string() });
		const other = z.object({ other: z.string().optional() });
		const schemas = [
			z.union([account, z.object({ team: z.string() })]),
			account.and(other),
			z.union([account, other]).meta({ id: `Named-${part}` }),
		];

		for (const schema of schemas) {
			const send = serveWith(part, schema);
			expect(await send("A")).toBe(200);
			expect(await send("B")).toBe(422);
		}
	},
);

test.each(["headers", "cookies"] as const)(
	"%s whose names cannot be known are refused at start",
	(part) => {
		for (const schema of [
			z.record(z.string(), z.string()),
			z.union([z.object({ a: z.string() }), z.record(z.string(), z.string())]),
			z.any(),
		]) {
			expect(() => serveWith(part, schema)).toThrow(/named fields/u);
		}
	},
);

// Of the declared type, so the compiler does not know that agents are kept out.
const fromElsewhere = ((): AgentPolicy => hidden)();

const signedIn = defineEndpoint({
	...shared,
	agent: { effect: "write", describe: "x", expose: true },
	method: "POST",
	path: "/",
	responses: { 200: ok },
});
const open = defineEndpoint({
	...shared,
	access: "public",
	agent: { effect: "read", expose: true },
	method: "GET",
	path: "/open",
	responses: { 200: ok },
});
const openUnknown = defineEndpoint({
	...shared,
	access: "public",
	agent: fromElsewhere,
	method: "GET",
	path: "/unknown",
	responses: { 200: ok },
});
const widened = (agent: AgentPolicy) =>
	defineEndpoint({
		...shared,
		access: "public",
		agent,
		method: "GET",
		path: "/wide",
		responses: { 200: ok },
	});
const ruled = apiOf({
	open,
	openUnknown,
	signedIn,
	wide: widened(hidden),
});

test("every endpoint with sign-in lists 403, a public one only if agents are kept out", () => {
	type Errors<Id extends "g.open" | "g.signedIn" | "g.wide"> =
		keyof EndpointInfo<typeof ruled, Id>["error"];
	const signed: Errors<"g.signedIn"> = "forbidden";
	const wide: Errors<"g.wide"> = "forbidden";
	// @ts-expect-error anyone may use it
	const anyone: Errors<"g.open"> = "forbidden";

	const listed = Object.fromEntries(
		listEndpoints(ruled).map(({ error, id }) => [
			id,
			Object.hasOwn(error, "forbidden"),
		]),
	);
	expect([signed, wide, anyone]).toHaveLength(3);
	expect(listed).toEqual({
		"g.open": false,
		"g.openUnknown": true,
		"g.signedIn": true,
		"g.wide": true,
	});
	const { paths } = createOpenApiDocument(ruled) as unknown as {
		paths: Record<string, Record<string, { responses: object }>>;
	};
	expect(Object.keys(paths["/g"]?.["post"]?.responses ?? {})).toContain("403");
});

test("the policy is asked for every endpoint with sign-in, and for no public one", async () => {
	const asked: string[] = [];
	const server = implement(
		ruled,
		["open", "openUnknown", "signedIn", "wide"].map((name) => ({
			id: `g.${name}`,
			run: ({ reply }: { reply: (status: 200, body: string) => never }) =>
				reply(200, "done"),
		})) as never,
		{
			createContext: () => ({}),
			onError: () => {},
			policy: {
				decide: ({ endpoint }) => {
					asked.push(endpoint.id);
					return { decision: "deny", detail: "no" };
				},
			},
			resolveActor: person,
		},
	);
	const send = async (path: string, method = "GET") =>
		(await server.fetch(new Request(`http://x${path}`, { method }))).status;

	expect(await send("/g", "POST")).toBe(403);
	expect(await send("/g/open")).toBe(200);
	expect(asked).toEqual(["g.signedIn"]);
});

const base = {
	...shared,
	agent: hidden,
	method: "GET",
	path: "/",
	responses: { 200: ok },
} as const;
const good = defineEndpoint(base);

const loose = (define: unknown, value: unknown) => () =>
	(define as (value: unknown) => unknown)(value);
const without = (key: keyof typeof base) =>
	Object.fromEntries(Object.entries(base).filter(([name]) => name !== key));
const groupBase = {
	description: "x",
	endpoints: { a: good },
	id: "g",
	path: "/g",
	title: "x",
};
const apiBase = { description: "x", title: "x", version: "1" };

test.each([
	[
		"a request without defineRequest",
		loose(defineEndpoint, { ...base, request: { body: z.string() } }),
		/defineRequest/u,
	],
	[
		"a response without defineResponse",
		loose(defineEndpoint, {
			...base,
			responses: { 200: { description: "x" } },
		}),
		/defineResponse/u,
	],
	["no agent", loose(defineEndpoint, without("agent")), /`agent`/u],
	["a null agent", loose(defineEndpoint, { ...base, agent: null }), /`agent`/u],
	["no path", loose(defineEndpoint, without("path")), /`path`/u],
	["no responses", loose(defineEndpoint, without("responses")), /`responses`/u],
	[
		"no endpoints",
		loose(defineEndpointGroup, { ...groupBase, endpoints: undefined }),
		/`endpoints`/u,
	],
	[
		"a plain endpoint",
		loose(defineEndpointGroup, { ...groupBase, endpoints: { a: base } }),
		/defineEndpoint/u,
	],
	[
		"a plain inner group",
		loose(defineEndpointGroup, { ...groupBase, groups: [{ def: groupBase }] }),
		/defineEndpointGroup/u,
	],
	["no groups", loose(defineApi, apiBase), /`groups`/u],
	[
		"a plain group",
		loose(defineApi, {
			...apiBase,
			groups: [{ def: { ...groupBase, scope: ["admin"] } }],
		}),
		/defineEndpointGroup/u,
	],
	[
		"a style that does not exist",
		loose(definePagination, {
			request: { cursor: "c", limit: "l" },
			response: { items: "i", next: "n" },
			style: "Cursor",
		}),
		/"cursor" or "offset".*"Cursor"/u,
	],
])("a caller without types is told about %s", (_, define, message) => {
	expect(define).toThrow(message);
});

test("a name is suggested only when it is near", () => {
	const flat = { items: "i", limit: "l", offset: "o", total: "t" };

	expect(loose(definePagination, { ...flat, stile: "cursor" })).toThrow(
		/Unknown key "stile" in definePagination\. The keys are /u,
	);
	expect(loose(definePagination, { ...flat, totl: "t" })).toThrow(
		'Did you mean "total"?',
	);
});

import { describe, expect, test } from "bun:test";
import { z } from "zod";

import { dropUnknownFields } from "../src/events/unknown-fields";
import {
	defineApi,
	defineConventions,
	defineEndpoint,
	defineEndpointGroup,
	defineRequest,
	defineResponse,
} from "../src/index";
import { toJsonSchema } from "../src/json-schema";
import { createImplementer, implement } from "../src/server/index";
import { walkUnknownFields } from "../src/unknown-fields";

type Node = { readonly child?: Node | undefined; readonly kind: "a" | "b" };

const node: z.ZodType<Node> = z
	.lazy(() =>
		z.union([
			z.object({ child: node.optional(), kind: z.literal("a") }),
			z.object({ child: node.optional(), kind: z.literal("b") }),
		]),
	)
	.meta({ id: "Node" });

const chain = (depth: number, leaf: object = { kind: "a" }): object => {
	let value = leaf;
	for (let at = 1; at < depth; at += 1) {
		value = { child: value, kind: "a" };
	}
	return value;
};

/** A recursive union with nothing that tells its branches apart. */
const plain = {
	$defs: {
		N: {
			anyOf: [
				{ properties: { child: { $ref: "#/$defs/N" }, a: {} }, type: "object" },
				{ properties: { child: { $ref: "#/$defs/N" }, b: {} }, type: "object" },
			],
		},
	},
	$ref: "#/$defs/N",
};
const nested = (depth: number): object => {
	let value: object = { no: 1 };
	for (let at = 1; at < depth; at += 1) {
		value = { child: value };
	}
	return value;
};

const post = defineEndpoint({
	access: "public",
	agent: { expose: false },
	description: "d",
	method: "POST",
	path: "/",
	request: defineRequest({ body: z.object({ root: node }) }),
	responses: { 204: defineResponse({ description: "ok" }) },
	summary: "s",
});
const api = defineApi({
	conventions: defineConventions({ unknownFields: "reject" }),
	description: "d",
	groups: [
		defineEndpointGroup({
			description: "d",
			endpoints: { make: post },
			id: "p",
			path: "/p",
			title: "p",
		}),
	],
	title: "t",
	version: "1",
});
const handler = createImplementer<object>()(api).handler(
	"p.make",
	({ reply }) => reply(204),
);
const server = implement(api, [handler], {
	allowAnyCaller: true,
	createContext: () => ({}),
	onError: (error) => {
		throw error;
	},
});
const send = (root: object) =>
	server.fetch(
		new Request("http://x.test/p", {
			body: JSON.stringify({ root }),
			headers: { "content-type": "application/json" },
			method: "POST",
		}),
	);

describe("a recursive union", () => {
	test("is checked by the server in time that grows with the value", async () => {
		const started = performance.now();
		expect((await send(chain(30))).status).toBe(204);
		const refused = await send(chain(30, { kind: "a", no: 1 }));
		expect(refused.status).toBe(422);
		expect(JSON.stringify(await refused.json())).toContain("unknown_field");
		expect(performance.now() - started).toBeLessThan(1000);
	});

	test.each(["any", "best"] as const)(
		"without a discriminator is too (%s)",
		(unions) => {
			const started = performance.now();
			const found = walkUnknownFields(plain, nested(30), {
				maxDepth: 64,
				unions,
			});
			expect(found.complete).toBe(true);
			expect(found.unknown).toHaveLength(1);
			expect(found.unknown[0]?.at(-1)).toBe("no");
			expect(performance.now() - started).toBeLessThan(1000);
		},
	);

	test("has its data cleaned in time that grows with the value", () => {
		const shape = z.toJSONSchema(z.object({ root: node }), { io: "input" });
		const started = performance.now();
		const { dropped } = dropUnknownFields(
			{ root: chain(28, { kind: "a", no: 1 }) },
			shape,
		);
		expect(dropped).toHaveLength(1);
		expect(performance.now() - started).toBeLessThan(1000);
	});
});

test("the work limit is reported, never silent", () => {
	const schema = { items: { properties: { a: {} } }, type: "array" };
	const list = Array.from({ length: 100 }, () => ({ a: 1, b: 2 }));
	const found = walkUnknownFields(schema, list, {
		maxDepth: 32,
		maxWork: 50,
		unions: "best",
	});
	expect(found).toEqual({ complete: false, unknown: [], value: list });
});

test("a request too complex to check is answered 422", async () => {
	// Hundreds of branches, and every item fits only the last one.
	const branches = Array.from({ length: 300 }, (_, index) =>
		z.object({ [`f${index}`]: z.number().optional() }),
	);
	const heavy = defineEndpoint({
		...post.def,
		request: defineRequest({
			body: z.object({
				list: z.array(z.union(branches)),
			}),
		}),
	});
	const heavyApi = defineApi({
		...api.def,
		groups: [
			defineEndpointGroup({
				description: "d",
				endpoints: { make: heavy },
				id: "p",
				path: "/p",
				title: "p",
			}),
		],
	});
	const heavyServer = implement(
		heavyApi,
		[
			createImplementer<object>()(heavyApi).handler("p.make", ({ reply }) =>
				reply(204),
			),
		],
		{
			allowAnyCaller: true,
			createContext: () => ({}),
			onError: () => undefined,
		},
	);
	const response = await heavyServer.fetch(
		new Request("http://x.test/p", {
			body: JSON.stringify({ list: new Array(80_000).fill({ f299: 1 }) }),
			headers: { "content-type": "application/json" },
			method: "POST",
		}),
	);
	expect(response.status).toBe(422);
	expect(JSON.stringify(await response.json())).toContain("too_complex");
});

describe("several unions on one value", () => {
	const either = (first: string, second: string) =>
		z.union([
			z.object({ [first]: z.string() }),
			z.object({ [second]: z.string() }),
		]);
	const unknownIn = (schema: object, value: object): string[] =>
		walkUnknownFields({ ...schema }, value, {
			maxDepth: 64,
			unions: "best",
		}).unknown.map((path) => path.join("."));

	test("are all judged", () => {
		const both = z.intersection(either("a", "b"), either("c", "d"));
		const schema = z.toJSONSchema(both, { io: "input" });
		expect(unknownIn(schema, { a: "1", c: "2" })).toEqual([]);
		expect(unknownIn(schema, { b: "1", d: "2" })).toEqual([]);
		expect(unknownIn(schema, { a: "1", d: "2", e: 3 })).toEqual(["e"]);
	});

	test("anyOf and oneOf of one schema are both judged", () => {
		const object = (name: string) => ({ properties: { [name]: {} } });
		const schema = {
			anyOf: [object("a"), object("b")],
			oneOf: [object("c"), object("d")],
		};
		expect(unknownIn(schema, { b: 1, d: 2 })).toEqual([]);
		expect(unknownIn(schema, { b: 1, x: 2 })).toEqual(["x"]);
	});

	test("a branch is chosen by what the other unions cannot explain", () => {
		const object = (...names: string[]) => ({
			properties: Object.fromEntries(names.map((name) => [name, {}])),
		});
		const schema = {
			allOf: [
				{ anyOf: [object("a", "x"), object("b")] },
				{ anyOf: [object("a"), object("c")] },
			],
		};
		expect(unknownIn(schema, { a: 1, b: 2 })).toEqual([]);
		expect(unknownIn(schema, { a: 1, c: 2 })).toEqual([]);
	});

	test("cost the sum of their branches, not the product", () => {
		const schema = {
			allOf: Array.from({ length: 12 }, (_, union) => ({
				anyOf: Array.from({ length: 8 }, (_unused, branch) => ({
					properties: { [`u${union}b${branch}`]: {} },
				})),
			})),
		};
		const value = Object.fromEntries(
			Array.from({ length: 12 }, (_, union) => [`u${union}b7`, 1]),
		);
		const started = performance.now();
		expect(unknownIn(schema, value)).toEqual([]);
		expect(performance.now() - started).toBeLessThan(200);
	});
});

/** A megabyte of the shape that costs the most: branches nothing tells apart. */
const megabyte = (branches: number, leaf: object) => {
	const schema = {
		$defs: {
			N: {
				anyOf: Array.from({ length: branches }, (_, index) => ({
					properties: {
						[`f${index}`]: {},
						kids: { items: { $ref: "#/$defs/N" }, type: "array" },
					},
				})),
			},
		},
		$ref: "#/$defs/N",
	};
	const size = JSON.stringify(leaf).length + 1;
	const kids = Array.from({ length: Math.floor(1_000_000 / size) }, () => ({
		...leaf,
	}));
	return { schema, value: { kids } };
};

describe("a body of one megabyte", () => {
	const options = { maxDepth: 64, maxUnknown: 20, unions: "best" } as const;

	test.each([5, 20])("passes when valid, %i branches", (branches) => {
		const { schema, value } = megabyte(branches, {
			[`f${branches - 1}`]: 1,
		});
		const found = walkUnknownFields(schema, value, options);
		expect(found.complete).toBe(true);
		expect(found.unknown).toEqual([]);
	});

	test.each([5, 20, 40])("is answered quickly, %i branches", (branches) => {
		const { schema, value } = megabyte(branches, { no: 1 });
		const started = performance.now();
		const found = walkUnknownFields(schema, value, options);
		// Far above what it takes, so that a busy machine does not fail it.
		expect(performance.now() - started).toBeLessThan(500);
		expect(found.complete).toBe(true);
		expect(found.unknown).toHaveLength(20);
	});
});

test("a field is unknown only if no choice of branches knows it", () => {
	const object = (...names: string[]) => ({
		properties: Object.fromEntries(names.map((name) => [name, {}])),
	});
	// Taking `c` first leaves `a` and `b`, which no one branch of the second has.
	const schema = {
		allOf: [
			{ anyOf: [object("c"), object("a", "b")] },
			{ anyOf: [object("a"), object("b"), object("c")] },
		],
	};
	const options = { maxDepth: 64, unions: "best" } as const;
	const unknown = (value: object) =>
		walkUnknownFields(schema, value, options).unknown;
	expect(unknown({ a: 1, b: 2, c: 3 })).toEqual([]);
	expect(unknown({ a: 1, b: 2, c: 3, d: 4 })).toEqual([["d"]]);
});

describe("a branch that cannot hold the value", () => {
	const address = z.object({ street: z.string() });
	const extra = { isAdmin: true, street: "x" };
	const unknownIn = (schema: object, value: unknown) =>
		walkUnknownFields({ ...schema }, value, {
			maxDepth: 64,
			unions: "best",
		}).unknown.map((path) => path.join("."));

	test.each([
		["string", z.string()],
		["boolean", z.boolean()],
		["array", z.array(address)],
		["literal", z.literal("none")],
		["enum", z.enum(["a", "b"])],
		["nested union", z.union([z.string(), z.number()])],
		["null", z.null()],
	])("knows no field of an object: %s", (_name, other) => {
		for (const union of [
			z.union([address, other]),
			z.union([other, address]),
		]) {
			const schema = z.toJSONSchema(union, { io: "input" });
			expect(unknownIn(schema, extra)).toEqual(["isAdmin"]);
		}
	});

	test.each([
		[{ $ref: "#/$defs/S" }],
		[{ allOf: [{ $ref: "#/$defs/S" }, { minLength: 1 }] }],
		[{ const: "none" }],
		[{ enum: ["a", 1, null] }],
		[{ anyOf: [{ $ref: "#/$defs/S" }, { type: ["number", "null"] }] }],
		[false],
	])("also through %j", (other) => {
		const schema = {
			$defs: { S: { type: "string" } },
			anyOf: [other, { properties: { street: {} }, type: "object" }],
		};
		expect(unknownIn(schema, extra)).toEqual(["isAdmin"]);
	});

	test("nor of a list an object", () => {
		const schema = z.toJSONSchema(z.union([address, z.array(address)]), {
			io: "input",
		});
		expect(unknownIn(schema, [extra])).toEqual(["0.isAdmin"]);
	});
});

test.each([
	[
		"a string there",
		z.string(),
		{ a: { isAdmin: true, street: "x" } },
		"a.isAdmin",
	],
	[
		"numbers in a list",
		z.array(z.number()),
		{ a: [{ isAdmin: true }] },
		"a.0.isAdmin",
	],
])("nor does a branch with %s", (_name, other, value, unknown) => {
	const object = z.object({ street: z.string() });
	const first = "0" in value.a ? z.array(object) : object;
	const schema = z.toJSONSchema(
		z.union([z.object({ a: other }), z.object({ a: first })]),
		{ io: "input" },
	);
	const found = walkUnknownFields({ ...schema }, value, {
		maxDepth: 64,
		unions: "best",
	});
	expect(found.unknown.map((path) => path.join("."))).toEqual([unknown]);
});

describe("a field is unknown when no fitting branch declares it", () => {
	const unknownIn = (schema: z.ZodType, value: object, text = false) =>
		walkUnknownFields({ ...z.toJSONSchema(schema, { io: "input" }) }, value, {
			maxDepth: 64,
			text,
			unions: "best",
		}).unknown.map((path) => path.join("."));
	const string = z.string();
	const card = z.literal("card");

	test.each([
		[
			"a required field is missing",
			z.union([
				z.object({ reason: string.optional() }),
				z.object({ amount: z.number(), currency: string }),
			]),
			{ amount: 10 },
			["amount"],
		],
		[
			"a scalar has another type",
			z.union([
				z.object({ reason: string.optional() }),
				z.object({ amount: z.number() }),
			]),
			{ amount: "10" },
			["amount"],
		],
		[
			"nested unions share a discriminator",
			z.union([
				z.object({ token: string, type: card }),
				z.union([
					z.object({ number: string, type: card }),
					z.object({ iban: string, type: z.literal("iban") }),
				]),
			]),
			{ number: "1", type: "card" },
			[],
		],
		[
			"a loose object is the other branch",
			z.union([
				z.object({ address: string, kind: z.literal("email") }),
				z.looseObject({ kind: string }),
			]),
			{ kind: "email", phone: "1" },
			[],
		],
		[
			"a record is the other branch",
			z.union([
				z.object({ kind: z.literal("x") }),
				z.record(string, z.union([string, z.number()])),
			]),
			{ kind: "x", p: 3 },
			[],
		],
		[
			"a discriminated union is nested",
			z.union([
				z.object({ op: z.literal("set"), value: string }),
				z.discriminatedUnion("mode", [
					z.object({
						mode: z.literal("m"),
						n: z.number(),
						op: z.literal("set"),
					}),
					z.object({ mode: z.literal("d"), op: z.literal("del") }),
				]),
			]),
			{ mode: "m", n: 1, op: "set" },
			[],
		],
		[
			"the schema converts the value, so all branches count",
			z.union([
				z.object({ a: z.coerce.number() }),
				z.object({ a: z.coerce.number(), b: z.number() }),
			]),
			{ a: "1", b: 2, c: 3 },
			["c"],
		],
	])("%s", (_name, schema, value, unknown) => {
		expect(unknownIn(schema, value)).toEqual(unknown);
	});

	test("values of a query are compared as text", () => {
		const schema = z.union([
			z.object({ page: z.number().int(), size: z.number() }),
			z.object({ all: z.boolean(), tag: z.array(string).optional() }),
		]);
		expect(unknownIn(schema, { page: "1", size: "2" }, true)).toEqual([]);
		expect(unknownIn(schema, { all: "true", tag: "a" }, true)).toEqual([]);
		expect(unknownIn(schema, { all: "true", size: "2" }, true)).toEqual([
			"size",
		]);
	});
});

describe("what the schema library says is taken into the check", () => {
	const answer = async (
		request: { body?: z.ZodType; query?: z.ZodType },
		sent: string,
	) => {
		const endpoint = defineEndpoint({
			access: "public",
			agent: { expose: false },
			description: "d",
			method: request.body ? "POST" : "GET",
			path: "/",
			// SAFETY: the tests give one of the two.
			request: defineRequest(request as { body: z.ZodType }),
			responses: { 204: defineResponse({ description: "ok" }) },
			summary: "s",
		});
		const api = defineApi({
			conventions: defineConventions({ unknownFields: "reject" }),
			description: "d",
			groups: [
				defineEndpointGroup({
					description: "d",
					endpoints: { make: endpoint },
					id: "p",
					path: "/p",
					title: "p",
				}),
			],
			title: "t",
			version: "1",
		});
		const server = implement(
			api,
			[
				createImplementer<object>()(api).handler("p.make", ({ reply }) =>
					reply(204),
				),
			],
			{ allowAnyCaller: true, createContext: () => ({}), onError: () => {} },
		);
		const response = await server.fetch(
			request.body
				? new Request("http://x.test/p", {
						body: sent,
						headers: { "content-type": "application/json" },
						method: "POST",
					})
				: new Request(`http://x.test/p?${sent}`),
		);
		if (response.status === 204) {
			return "accepted";
		}
		const { issues } = (await response.json()) as {
			issues: { path: string }[];
		};
		return issues.map(({ path }) => path).join(" ");
	};

	const a = z.object({ a: z.string() });
	const text = z.string();

	test.each([
		[
			"an object made open by a loose one beside it",
			a.and(z.looseObject({})),
			{ a: "x", q: 1 },
			"accepted",
		],
		[
			"the same, deeper",
			z.object({ in: a.and(z.looseObject({})) }),
			{ in: { a: "x", q: 1 } },
			"accepted",
		],
		[
			"a coerced value in a union",
			z.union([
				z.object({ n: z.coerce.number(), note: text.optional() }),
				z.object({ n: text }),
			]),
			{ n: "1", note: "hi" },
			"accepted",
		],
		[
			"a preprocessed value in a union",
			z.union([
				z.object({
					at: z.preprocess(
						(value) => JSON.parse(String(value)),
						z.object({ x: z.number() }),
					),
					note: text.optional(),
				}),
				z.object({ at: text }),
			]),
			{ at: '{"x":1}', note: "hi" },
			"accepted",
		],
		[
			"a record of fixed keys beside an object",
			z.union([z.record(z.enum(["a", "b"]), text), z.object({ c: text })]),
			{ c: "1", isAdmin: "true" },
			"body.isAdmin",
		],
		[
			"a partial record beside an object",
			z.union([
				z.partialRecord(z.enum(["a", "b"]), text),
				z.object({ c: text }),
			]),
			{ c: "1", isAdmin: "true" },
			"body.isAdmin",
		],
		[
			"a record of patterned keys beside an object",
			z.union([z.record(z.string().regex(/^a/u), text), z.object({ c: text })]),
			{ c: "1", isAdmin: "true" },
			"body.isAdmin",
		],
		[
			"a partial record joined with an object, in a union",
			z.union([
				a.and(z.partialRecord(z.enum(["x"]), text)),
				z.object({ c: text }),
			]),
			{ a: "1", x: "2" },
			"accepted",
		],
	])("%s", async (_name, body, value, expected) => {
		expect(await answer({ body }, JSON.stringify(value))).toBe(expected);
	});

	test("a query name such as __proto__ is a field like any other", async () => {
		const query = z.object({ page: text });
		expect(await answer({ query }, "page=1&__proto__=1")).toBe(
			"query.__proto__",
		);
	});

	test("data of an event keeps what a loose intersection allows", () => {
		const shape = toJsonSchema(a.and(z.looseObject({})), "input", {}, true);
		const found = dropUnknownFields({ a: "x", q: 1 }, shape);
		expect(found.value).toEqual({ a: "x", q: 1 });
	});

	test("a long list of allowed values is counted and quick", () => {
		const values = Array.from({ length: 20_000 }, (_, at) => `v${at}`);
		const schema = {
			anyOf: [
				{ properties: { k: { enum: values } }, type: "object" },
				{ properties: { j: {} }, type: "object" },
			],
		};
		const list = {
			items: schema,
			type: "array",
		};
		const started = performance.now();
		const found = walkUnknownFields(
			list,
			Array.from({ length: 60_000 }, () => ({ k: "v19999" })),
			{ maxDepth: 64, unions: "best" },
		);
		expect(found.unknown).toEqual([]);
		expect(performance.now() - started).toBeLessThan(500);
	});
});

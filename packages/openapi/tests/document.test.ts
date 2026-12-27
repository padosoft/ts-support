import { expect, test } from "bun:test";
import { toJsonSchema } from "@valibot/to-json-schema";
import type { GenericSchema } from "valibot";
import { z } from "zod";
import {
	createOpenApiDocument,
	fromRouteCollections,
} from "../src/document/index";
import type { Endpoint, RequestConfig } from "../src/internal";
import {
	defineApi,
	defineBinary,
	defineEndpoint,
	defineEndpointGroup,
	defineError,
	defineRequest,
} from "../src/internal";
import { contract } from "./fixture";

const converters = {
	// SAFETY: this converter only receives schemas whose vendor is "valibot".
	valibot: (schema: unknown) => ({ ...toJsonSchema(schema as GenericSchema) }),
};

test("describes every endpoint, error and scope", () => {
	const document = createOpenApiDocument(contract, {
		converters,
		securitySchemes: { token: { scheme: "bearer", type: "http" } },
	});
	expect(Object.keys(document.paths)).toEqual([
		"/notes/{id}/file",
		"/notes",
		"/notes/{id}",
		"/notes/tags",
	]);
	const update = document.paths["/notes/{id}"]?.["put"];
	expect(update).toMatchObject({
		operationId: "notes.update",
		parameters: [
			{ in: "path", name: "id", required: true, schema: { type: "string" } },
		],
		security: [{ token: ["read", "write"] }],
	});
	expect(Object.keys(update?.["responses"] ?? {})).toEqual([
		"200",
		"204",
		"400",
		"401",
		"403",
		"404",
		"409",
		"413",
		"415",
		"422",
		"500",
	]);
	const list = document.paths["/notes"]?.["get"];
	expect(list).toMatchObject({
		parameters: [{ name: "limit", required: false }, { name: "tags" }],
	});
	expect(JSON.stringify(list)).toContain("One note");
});

test("shares named schemas through components", () => {
	const money = z.object({ cents: z.int() }).meta({ id: "Money" });
	const imported = fromRouteCollections(
		{
			things: {
				path: "/things",
				routes: {
					getThing: {
						method: "get",
						path: "/{id}",
						request: { params: z.object({ id: z.string() }) },
						responses: {
							200: {
								content: {
									"application/json": { schema: z.object({ price: money }) },
								},
								description: "ok",
							},
							404: { description: "missing" },
						},
					},
				},
			},
		},
		{ description: "x", title: "x", version: "1" },
	);
	const document = createOpenApiDocument(imported);
	expect(JSON.stringify(document.paths)).toContain(
		"#/components/schemas/Money",
	);
	expect(document.components["schemas"]).toHaveProperty(
		"Money.properties.cents",
	);
});

test("keeps the sent and received variants of a schema apart", () => {
	const inner = z.object({ size: z.number().default(1) }).meta({ id: "Inner" });
	const outer = z.object({ inner }).meta({ id: "Outer" });
	const imported = fromRouteCollections(
		{
			things: {
				path: "/things",
				routes: {
					save: {
						method: "put",
						path: "/",
						request: {
							body: { content: { "application/json": { schema: outer } } },
						},
						responses: {
							200: {
								content: { "application/json": { schema: outer } },
								description: "ok",
							},
						},
					},
				},
			},
		},
		{ description: "x", title: "x", version: "1" },
	);
	const { components } = createOpenApiDocument(imported);
	// Responses are described first, so requests get the longer name.
	expect(components["schemas"]).toMatchObject({
		Outer: { properties: { inner: { $ref: "#/components/schemas/Inner" } } },
		OuterInput: {
			properties: { inner: { $ref: "#/components/schemas/InnerInput" } },
		},
	});
});

const tooMany = defineError({
	code: "tooMany",
	description: "x",
	details: z.object({ limit: z.number() }),
	resolution: "x",
	status: 409,
});

/** The document of an API with one endpoint for each request: `/x/e0`, `/x/e1` and so on. */
const describeRequests = (...requests: readonly RequestConfig[]) => {
	const endpoints = Object.fromEntries(
		requests.map((request, index) => [
			`e${index}`,
			defineEndpoint<Endpoint["def"]>({
				agent: { expose: false },
				description: "x",
				errors: [tooMany],
				method: "POST",
				path: `/e${index}`,
				request: defineRequest(request),
				responses: {},
				scopes: ["read"],
				summary: "x",
			}),
		]),
	);
	const group = defineEndpointGroup({
		description: "x",
		endpoints,
		id: "x",
		path: "/x",
		title: "x",
	});
	return createOpenApiDocument(
		defineApi({
			description: "x",
			groups: [group],
			title: "x",
			version: "1",
		}),
	);
};

test("reads the parameters of a named schema", () => {
	const query = z.object({ page: z.number() }).meta({ id: "Page" });
	expect(describeRequests({ query }).paths["/x/e0"]?.["post"]).toMatchObject({
		parameters: [{ in: "query", name: "page", required: true }],
	});
});

test("refuses parameters it cannot describe", () => {
	const query = z.union([
		z.object({ a: z.string() }),
		z.object({ b: z.string() }),
	]);
	expect(() => describeRequests({ query })).toThrow(
		'Expected the query schema of "x.e0" to be an object with named fields',
	);
});

test("keeps schemas that contain themselves valid and apart", () => {
	const tree = z.object({
		get children() {
			return z.array(tree);
		},
	});
	const chain = z.object({
		get next() {
			return chain.optional();
		},
	});
	const list = z.object({
		get rest() {
			return z.array(list);
		},
		size: z.number(),
	});
	const document = describeRequests(
		{ body: tree },
		{ body: chain },
		{ body: z.object({ tree }) },
		{ body: z.object({ chain }) },
		{ body: z.object({ list }) },
		{ body: tree },
	);
	const names = Object.keys(document.components["schemas"] ?? {});
	expect(names).toEqual([
		"Problem",
		"__root",
		"__root_2",
		"__schema0",
		"__schema0_2",
		"__schema0_3",
	]);
	const references = JSON.stringify(document).matchAll(
		/"\$ref":"(?<target>[^"]+)"/gu,
	);
	for (const { groups } of references) {
		expect(names.map((name) => `#/components/schemas/${name}`)).toContain(
			groups?.["target"] ?? "missing",
		);
	}
});

test("describes error details, body errors and optional bodies", () => {
	const document = describeRequests(
		{ body: z.object({ a: z.string() }).optional() },
		{ body: z.object({ a: z.string() }) },
		{ body: defineBinary({ contentTypes: ["text/plain"] }) },
		{},
	);
	const read = (index: number) => document.paths[`/x/e${index}`]?.["post"];
	const statuses = (index: number) =>
		Object.keys(read(index)?.["responses"] ?? {});
	expect(read(0)).toMatchObject({ requestBody: { required: false } });
	expect(read(1)).toMatchObject({ requestBody: { required: true } });
	expect(statuses(1)).toEqual([
		"400",
		"401",
		"403",
		"409",
		"413",
		"415",
		"422",
		"500",
	]);
	// Without a declared size, a file is never too large.
	expect(statuses(2)).toEqual(["401", "403", "409", "415", "422", "500"]);
	expect(statuses(3)).toEqual(["401", "403", "409", "422", "500"]);
	expect(JSON.stringify(read(3))).toContain('"limit":{"type":"number"}');
	// No security schemes: it must not look open to everybody.
	expect(read(3)).toMatchObject({ security: [{ signIn: ["read"] }] });
});

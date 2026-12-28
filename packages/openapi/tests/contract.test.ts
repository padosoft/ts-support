import { describe, expect, test } from "bun:test";

import { z } from "zod";
import type { Endpoint } from "../src/internal";
import {
	comparePaths,
	defineEndpoint,
	defineEndpointGroup,
	getEndpointInfo,
	listEndpoints,
	toJsonSchema,
	validateSchema,
} from "../src/internal";
import {
	contract,
	createTag,
	noteEndpoints,
	noteSchema,
	updateNote,
} from "./fixture";

describe("listEndpoints", () => {
	test("builds ids and paths through nested groups", () => {
		expect(
			listEndpoints(contract).map(({ id, method, path }) => [id, method, path]),
		).toEqual([
			["notes.download", "GET", "/notes/{id}/file"],
			["notes.list", "GET", "/notes"],
			["notes.update", "PUT", "/notes/{id}"],
			["notes.tags.create", "POST", "/notes/tags"],
		]);
	});

	test("passes errors and scopes down from the groups", () => {
		const info = getEndpointInfo(contract, "notes.update");
		expect(Object.keys(info.error)).toEqual([
			"unauthorized",
			"forbidden",
			"readOnly",
			"noteNotFound",
		]);
		expect(info.scopes).toEqual(["read", "write"]);
		expect(getEndpointInfo(contract, "notes.tags.create").scopes).toEqual([
			"read",
		]);
	});
});

describe("getEndpointInfo", () => {
	test("works on an endpoint, a group and a contract", () => {
		expect(getEndpointInfo(updateNote).path).toBe("/{id}");
		expect(getEndpointInfo(noteEndpoints, "update").path).toBe("/notes/{id}");
		expect(getEndpointInfo(contract, "notes.update").path).toBe("/notes/{id}");
	});
});

describe("guardrails", () => {
	test("rejects names and paths that would break ids and urls", () => {
		const base = { description: "x", endpoints: {}, title: "x" } as const;
		expect(() =>
			defineEndpointGroup({ ...base, id: "Bad-Name", path: "/x" }),
		).toThrow("camelCase");
		expect(() =>
			defineEndpointGroup({ ...base, id: "ok", path: "/x/" }),
		).toThrow("final slash");
	});

	test("rejects path parameters that routers read differently", () => {
		for (const segment of ["{note-id}", "{note.id}", "{}", "file-{id}"]) {
			expect(() =>
				defineEndpoint<Endpoint["def"]>({
					agent: { expose: false },
					description: "x",
					method: "GET",
					path: `/${segment}`,
					responses: {},
					summary: "x",
				}),
			).toThrow("expected a parameter such as {noteId}, alone between slashes");
		}
	});

	test("path parameters and params schema must agree", () => {
		const rest = {
			agent: { expose: false },
			description: "x",
			method: "GET",
			responses: {},
			summary: "x",
		} as const;

		// @ts-expect-error the params schema does not define {id}
		defineEndpoint({ ...rest, path: "/{id}" });
		defineEndpoint({ ...rest, path: "/plain" });
	});

	test("plain objects are not accepted in place of definitions", () => {
		expect(() =>
			defineEndpointGroup({
				description: "x",
				// @ts-expect-error an endpoint must come from defineEndpoint
				endpoints: { plain: { method: "GET" } },
				id: "plain",
				path: "/plain",
				title: "x",
			}),
		).toThrow("to be made with defineEndpoint");
	});
});

describe("schemas from two libraries", () => {
	test("validate through the same function", async () => {
		expect(await validateSchema(noteSchema, { id: 1 })).toMatchObject({
			issues: [{ path: "id" }, { path: "text" }],
		});
		const { body } = getEndpointInfo(createTag).request;

		if (!body || "~definedBy" in body) {
			throw new Error("Expected a schema body.");
		}

		expect(await validateSchema(body, { name: "ok" })).toEqual({
			value: { name: "ok", weight: 1 },
		});
		expect(await validateSchema(body, { name: "x" })).toMatchObject({
			issues: [{ path: "name" }],
		});
	});

	test("give JSON Schema, or say which converter is missing", () => {
		expect(toJsonSchema(z.object({ a: z.string() }), "input")).toMatchObject({
			properties: { a: { type: "string" } },
			type: "object",
		});
		const { body } = getEndpointInfo(createTag).request;

		if (!body || "~definedBy" in body) {
			throw new Error("Expected a schema body.");
		}

		expect(() => toJsonSchema(body, "input")).toThrow(
			'Add a converter for "valibot"',
		);
		expect(
			toJsonSchema(body, "input", { valibot: () => ({ type: "object" }) }),
		).toEqual({
			type: "object",
		});
	});
});

test("fixed segments are tried before parameters, at every position", () => {
	const paths = ["/{id}/{tag}", "/{id}", "/{id}/archive", "/notes/{id}", "/a"];
	const expected = [
		"/a",
		"/{id}",
		"/notes/{id}",
		"/{id}/archive",
		"/{id}/{tag}",
	];
	expect(paths.toSorted(comparePaths)).toEqual(expected);
	expect(paths.toReversed().toSorted(comparePaths)).toEqual(expected);
});

test("a schema that contains itself refers to a definition, not to the document", () => {
	const tree = z.object({
		get children() {
			return z.array(tree);
		},
	});
	expect(toJsonSchema(tree, "input")).toMatchObject({
		$defs: {
			__root: {
				properties: { children: { items: { $ref: "#/$defs/__root" } } },
			},
		},
		$ref: "#/$defs/__root",
	});
});

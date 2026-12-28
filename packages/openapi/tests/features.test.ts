import { expect, expectTypeOf, test } from "bun:test";
import { z } from "zod";

import type { EndpointInfo } from "../src/internal";
import {
	builtInErrors,
	createProblem,
	defineEndpoint,
	defineOperation,
	definePagination,
	defineResponse,
	defineStream,
	fillTemplate,
	getEndpointInfo,
	listEndpoints,
	validateSchema,
} from "../src/internal";
import { buildApiModel } from "../src/model/index";
import { conventions, cursorPages, featureApi } from "./feature-fixture";
import { contract } from "./fixture";

const base = {
	agent: { expose: false },
	description: "x",
	method: "GET",
	path: "/",
	responses: {},
	summary: "x",
} as const;
const result = z.object({ id: z.string() });

test("stream, operation and pagination exclude each other", () => {
	expect(() =>
		defineEndpoint({
			...base,
			// @ts-expect-error both fields are set
			operation: defineOperation({ result }),
			// @ts-expect-error both fields are set
			stream: defineStream({ events: { a: result } }),
		}),
	).toThrow("exclude each other");
	expect(() =>
		defineEndpoint({
			...base,
			// @ts-expect-error both fields are set
			pagination: cursorPages,
			// @ts-expect-error both fields are set
			stream: defineStream({ events: { a: result } }),
		}),
	).toThrow("exclude each other");
	defineEndpoint({ ...base, pagination: cursorPages });
});

test("a stream cannot be idempotent", () => {
	expect(() =>
		// @ts-expect-error an endless answer cannot be saved
		defineEndpoint({
			...base,
			idempotency: "optional",
			method: "POST",
			stream: defineStream({ events: { a: result } }),
		}),
	).toThrow("idempotency");
});

test("a deprecation needs dates that exist", () => {
	const deprecate = (since: string, sunset?: string) => () =>
		defineEndpoint({
			...base,
			deprecated: {
				reason: "x",
				replacement: "y",
				since,
				...(sunset === undefined ? undefined : { sunset }),
			},
		});
	for (const wrong of [
		"soon",
		"2026-13-01",
		"2026-02-30",
		"2026-04-31T10:00:00Z",
	]) {
		expect(deprecate(wrong)).toThrow("since");
		expect(deprecate("2026-01-01", wrong)).toThrow("sunset");
	}
	expect(deprecate("2028-02-29", "2028-03-01T00:00:00+01:00")).not.toThrow();
});

test("definitions that contradict themselves are refused", () => {
	expect(() => defineEndpoint({ ...base, actors: ["agent"] })).toThrow(
		"expose",
	);
	expect(() =>
		defineEndpoint({
			...base,
			actors: ["person"],
			agent: { effect: "read", expose: true },
		}),
	).toThrow('include "agent"');
	expect(() =>
		defineEndpoint({
			...base,
			agent: { describe: "Change {note}", effect: "write", expose: true },
		}),
	).toThrow("JSON Pointer");
	expect(() =>
		defineEndpoint({
			...base,
			deprecated: {
				reason: "x",
				replacement: "y",
				since: "2026-05-01",
				sunset: "2026-04-01",
			},
		}),
	).toThrow("sunset");
	expect(() =>
		definePagination({
			limits: { default: 20, max: 10 },
			request: { cursor: "c", limit: "l" },
			response: { items: "i", next: "n" },
			style: "cursor",
		}),
	).toThrow();
});

test("describe templates are filled from the input", () => {
	expect(
		fillTemplate("Set {/body/a~1b} of {/params/id} to {/body/missing}", {
			body: { "a/b": 2 },
			params: { id: "n1" },
		}),
	).toBe("Set 2 of n1 to ?");
});

test("issues carry a JSON Pointer beside the dotted path", async () => {
	const { issues } = await validateSchema(
		z.object({ "a/b": z.array(z.string()) }),
		{ "a/b": [1] },
	);
	expect(issues?.[0]).toMatchObject({ path: "a/b.0", pointer: "/a~1b/0" });
	expect(issues?.[0]?.code).toBeUndefined();
});

test("without conventions, codes and types stay as before", () => {
	expect(createProblem(builtInErrors.validationFailed.def)).toMatchObject({
		code: "validationFailed",
		type: "urn:problem:validationFailed",
	});
	expect(
		createProblem(builtInErrors.internalError.def, {}, conventions),
	).toMatchObject({
		code: "internal_error",
		type: "https://docs.example/errors/internal_error",
	});
});

test("features add their errors and responses", () => {
	const create = getEndpointInfo(featureApi, "notes.create");
	expect(Object.keys(create.error)).toEqual([
		"unauthorized",
		"forbidden",
		"idempotency_key_missing",
		"idempotency_key_reused",
		"idempotency_in_progress",
	]);
	expect(Object.keys(create.response)).toEqual(["201", "202"]);
	expect(
		Object.keys(getEndpointInfo(featureApi, "notes.update").error),
	).toEqual([
		"unauthorized",
		"forbidden",
		"precondition_failed",
		"precondition_required",
	]);
	expect(Object.keys(getEndpointInfo(featureApi, "notes.watch").error)).toEqual(
		["unauthorized", "forbidden", "position_expired"],
	);
	expect(
		Object.keys(getEndpointInfo(featureApi, "notes.render").response),
	).toEqual(["202"]);
});

test("the types know about approvals, operations and streams", () => {
	type Create = EndpointInfo<typeof featureApi, "notes.create">;
	type Render = EndpointInfo<typeof featureApi, "notes.render">;
	type Watch = EndpointInfo<typeof featureApi, "notes.watch">;
	type List = EndpointInfo<typeof featureApi, "notes.list">;

	expectTypeOf<Create["response"][202]["body"]>().toEqualTypeOf<{
		object: "proposal";
		operation_url: string | null;
		status: "pending" | "approved" | "rejected";
		summary: string;
	}>();
	expectTypeOf<
		Extract<Render["response"][202]["body"], { object: "operation" }>["result"]
	>().toEqualTypeOf<{ url: string } | null>();
	expectTypeOf<
		Extract<Render["response"][202]["body"], { object: "proposal" }>["summary"]
	>().toEqualTypeOf<string>();
	expectTypeOf<Watch["response"][200]["body"]>().toExtend<
		AsyncIterable<{ type: "changed" }>
	>();
	expectTypeOf<keyof List["response"]>().toEqualTypeOf<200>();
});

test("the model is plain JSON, versioned and always the same", () => {
	const model = buildApiModel(featureApi);
	expect(model.modelVersion).toBe(1);
	expect(JSON.parse(JSON.stringify(model))).toStrictEqual(model);
	expect(JSON.stringify(buildApiModel(featureApi))).toBe(JSON.stringify(model));
	expect(model.endpoints.map(({ id }) => id)).toEqual(
		listEndpoints(featureApi).map(({ id }) => id),
	);
	expect(model.conventions?.codeCase).toBe("snake_case");
	expect(model.agentApproval?.schema).toMatchObject({ type: "object" });
	expect(model.endpoints.filter(({ approval }) => approval)).toHaveLength(3);
	expect(
		buildApiModel(contract, {
			converters: {
				valibot: () => ({ type: "object" }),
			},
		}).conventions,
	).toBeUndefined();
});

test("a response without a body needs no schema", () => {
	const model = defineEndpoint({
		...base,
		responses: { 204: defineResponse({ description: "x" }) },
	});
	expect(model.def.responses[204].def.description).toBe("x");
});

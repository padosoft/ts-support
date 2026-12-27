import { expectTypeOf, test } from "bun:test";

import { z } from "zod";
import type {
	EndpointId,
	EndpointInfo,
	EndpointInput,
	EndpointOutput,
} from "../src/index";
import { defineEndpoint, defineRequest } from "../src/index";
import type { contract, noteEndpoints, updateNote } from "./fixture";

type FromContract = EndpointInfo<typeof contract, "notes.update">;

type FromGroup = EndpointInfo<typeof noteEndpoints, "update">;

type Alone = EndpointInfo<typeof updateNote>;

type List = EndpointInfo<typeof contract, "notes.list">;

test("EndpointInfo gives the same types from endpoint, group and contract", () => {
	expectTypeOf<FromContract["request"]["body"]>().toEqualTypeOf<{
		text: string;
	}>();
	expectTypeOf<FromGroup["request"]["body"]>().toEqualTypeOf<{
		text: string;
	}>();
	expectTypeOf<Alone["request"]["body"]>().toEqualTypeOf<{ text: string }>();
	expectTypeOf<FromContract["path"]>().toEqualTypeOf<"/notes/{id}">();
	expectTypeOf<FromContract["response"][200]["body"]>().toEqualTypeOf<{
		id: string;
		text: string;
	}>();
	expectTypeOf<
		FromContract["response"][204]["body"]
	>().toEqualTypeOf<undefined>();
});

test("errors include those of the groups", () => {
	expectTypeOf<keyof FromContract["error"]>().toEqualTypeOf<
		"forbidden" | "noteNotFound" | "readOnly" | "unauthorized"
	>();
	expectTypeOf<keyof Alone["error"]>().toEqualTypeOf<
		"forbidden" | "noteNotFound" | "unauthorized"
	>();
	expectTypeOf<
		FromContract["error"]["noteNotFound"]["status"]
	>().toEqualTypeOf<404>();
	expectTypeOf<
		NonNullable<FromContract["error"]["noteNotFound"]["body"]["details"]>
	>().toEqualTypeOf<{
		id: string;
	}>();
});

test("input and parsed request differ where the schema changes the value", () => {
	expectTypeOf<List["request"]["query"]>().toEqualTypeOf<{
		limit?: number | undefined;
		tags?: string[] | undefined;
	}>();
	expectTypeOf<
		List["request"]["parsed"]["query"]["limit"]
	>().toEqualTypeOf<number>();
	expectTypeOf<List["request"]["body"]>().toEqualTypeOf<undefined>();
});

test("ids, inputs and outputs", () => {
	expectTypeOf<EndpointId<typeof contract>>().toEqualTypeOf<
		"notes.download" | "notes.list" | "notes.tags.create" | "notes.update"
	>();
	expectTypeOf<
		EndpointOutput<typeof contract, "notes.download">
	>().toEqualTypeOf<Blob>();
	const empty: EndpointInput<typeof contract, "notes.list"> = {};
	// @ts-expect-error params and body are required
	const incomplete: EndpointInput<typeof contract, "notes.update"> = {
		params: { id: "a" },
	};
	expectTypeOf(empty).not.toBeAny();
	expectTypeOf(incomplete).not.toBeAny();

	// @ts-expect-error the id does not exist
	type Unknown = EndpointInfo<typeof contract, "notes.nope">;

	expectTypeOf<Unknown>().not.toBeUndefined();
});

test("a body that may be missing is an optional key", () => {
	const search = defineEndpoint({
		agent: { expose: false },
		description: "x",
		method: "POST",
		path: "/",
		request: defineRequest({ body: z.object({ text: z.string() }).optional() }),
		responses: {},
		summary: "x",
	});
	const empty: EndpointInput<typeof search> = {};
	expectTypeOf(empty.body).toEqualTypeOf<{ text: string } | undefined>();
});

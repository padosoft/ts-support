import { expect, test } from "bun:test";

import { toJsonSchema, validateSchema } from "../src/internal";
import { createMockFetch, createSample } from "../src/mock/index";
import { contract, edgeContract, noteSchema } from "./fixture";

test("samples satisfy their schema", async () => {
	const sample = createSample(toJsonSchema(noteSchema, "output"));
	expect((await validateSchema(noteSchema, sample)).issues).toBeUndefined();
});

test("answers with examples, samples and overrides", async () => {
	const send = createMockFetch(contract, {
		overrides: { "notes.update": { id: "z", text: "override" } },
	});
	expect(await (await send(new Request("http://mock/notes"))).json()).toEqual({
		items: [{ id: "a", text: "Hello" }],
	});
	const updated = await send(
		new Request("http://mock/notes/1", { method: "PUT" }),
	);
	expect(await updated.json()).toEqual({ id: "z", text: "override" });
	expect(
		await (await send(new Request("http://mock/notes/1/file"))).text(),
	).toBe("mock");
	await expect(send(new Request("http://mock/unknown"))).rejects.toThrow(
		"Expected an endpoint",
	);
});

test("chooses the same endpoint as the server", async () => {
	const send = createMockFetch(edgeContract, {
		overrides: { "edge.archive": { ran: "archive" } },
	});
	const response = await send(new Request("http://mock/edge/1/archive"));
	expect(await response.json()).toEqual({ ran: "archive" });
});

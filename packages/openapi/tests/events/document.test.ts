import { expect, test } from "bun:test";

import { createOpenApiDocument } from "../../src/document/index";
import { defineApi } from "../../src/index";
import { buildApiModel } from "../../src/model/index";

import { eventApi } from "./example";

test("the OpenAPI document lists the webhooks", () => {
	const { webhooks } = createOpenApiDocument(eventApi);
	expect(Object.keys(webhooks ?? {})).toEqual(["com.example.note.saved.v1"]);
	expect(webhooks?.["com.example.note.saved.v1"]).toMatchObject({
		post: {
			requestBody: {
				content: {
					"application/cloudevents+json": {
						examples: { "A note": { value: { data: { id: "a" } } } },
						schema: {
							properties: {
								data: { properties: { title: { type: "string" } } },
								type: { const: "com.example.note.saved.v1" },
							},
						},
					},
				},
				required: true,
			},
			responses: { 204: {}, 401: {}, 422: {} },
			"x-touches": ["notes.list"],
		},
	});
	const without = createOpenApiDocument(
		defineApi({ description: "d", groups: [], title: "t", version: "1" }),
	);
	expect("webhooks" in without).toBe(false);
});

test("the model alone gives the same webhooks", () => {
	const model = buildApiModel(eventApi);
	expect(model.events?.map(({ wireType }) => wireType)).toEqual([
		"com.example.note.saved.v1",
	]);
	expect(model.events?.[0]?.dataInput).toMatchObject({ type: "object" });
	expect(model.webhooks).toEqual([
		{
			description: "Sent to your address when a note is saved.",
			wireType: "com.example.note.saved.v1",
		},
	]);
	expect(createOpenApiDocument(JSON.parse(JSON.stringify(model)))).toEqual(
		createOpenApiDocument(eventApi),
	);
	const bare = buildApiModel(
		defineApi({ description: "d", groups: [], title: "t", version: "1" }),
	);
	expect("events" in bare || "webhooks" in bare).toBe(false);
});

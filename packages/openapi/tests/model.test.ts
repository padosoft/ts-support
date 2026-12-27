import { expect, test } from "bun:test";
import { z } from "zod";

import {
	defineApi,
	defineEndpoint,
	defineEndpointGroup,
	defineRequest,
	defineResponse,
} from "../src/index";
import { buildApiModel } from "../src/model/index";

const endpoint = (path: `/${string}`) =>
	defineEndpoint({
		agent: { expose: false },
		description: "x",
		method: "POST",
		path,
		request: defineRequest({ body: z.object({ name: z.string() }) }),
		responses: { 204: defineResponse({ description: "Done." }) },
		summary: "x",
	});

test("the model names the rules another server must implement", () => {
	const custom = endpoint("/custom");
	const api = defineApi({
		description: "x",
		groups: [
			defineEndpointGroup({
				description: "x",
				endpoints: {
					// A field that the runtime types do not declare yet.
					custom: {
						...custom,
						def: { ...custom.def, serverRules: ["/body/name"] },
					},
					plain: endpoint("/plain"),
				},
				id: "names",
				path: "/names",
				title: "Names",
			}),
		],
		title: "x",
		version: "1",
	});
	const [first, second] = buildApiModel(api).endpoints;
	expect(first?.serverRules).toEqual(["/body/name"]);
	expect(second && "serverRules" in second).toBe(false);
});

test("the model says which endpoints are public", () => {
	const open = defineEndpoint({
		access: "public",
		agent: { expose: false },
		description: "x",
		method: "GET",
		path: "/open",
		responses: { 204: defineResponse({ description: "Done." }) },
		summary: "x",
	});
	const [first, second] = buildApiModel(
		defineApi({
			description: "x",
			groups: [
				defineEndpointGroup({
					description: "x",
					endpoints: { open, closed: endpoint("/closed") },
					id: "a",
					path: "/a",
					title: "x",
				}),
			],
			title: "x",
			version: "1",
		}),
	).endpoints;
	expect(first?.access).toBe("public");
	expect(second && "access" in second).toBe(false);
});

import { expect, test } from "bun:test";
import { z } from "zod";

import {
	defineApi,
	defineEndpoint,
	defineEndpointGroup,
	defineRequest,
	defineResponse,
} from "../src/index";
import {
	createImplementer,
	createMemoryIdempotencyStore,
	implement,
} from "../src/server/index";

const shared = {
	agent: { expose: false },
	description: "x",
	summary: "x",
} as const;
const tagged = defineResponse({
	body: z.object({ run: z.number() }),
	description: "x",
	headers: z.object({ etag: z.string() }),
});
const api = defineApi({
	description: "x",
	groups: [
		defineEndpointGroup({
			description: "x",
			endpoints: {
				act: defineEndpoint({
					...shared,
					idempotency: "required",
					method: "POST",
					path: "/",
					request: defineRequest({
						query: z.object({ to: z.string().optional() }),
					}),
					responses: { 200: tagged },
				}),
				change: defineEndpoint({
					...shared,
					concurrency: "if_match",
					method: "PUT",
					path: "/",
					responses: { 200: tagged },
				}),
			},
			id: "n",
			path: "/n",
			title: "x",
		}),
	],
	title: "x",
	version: "1",
});

const serve = (etag = '"1"', valid = true) => {
	const runs = { count: 0 };
	const create = createImplementer<object>()(api);
	const answer = () => {
		runs.count += 1;
		// SAFETY: the invalid answer is what is tested.
		return { run: (valid ? runs.count : "none") as number };
	};
	const server = implement(
		api,
		[
			create.handler("n.act", ({ reply }) =>
				reply(200, answer(), { headers: { etag } }),
			),
			create.handler("n.change", ({ reply }) =>
				reply(200, answer(), { headers: { etag } }),
			),
		],
		{
			createContext: () => ({}),
			idempotencyStore: createMemoryIdempotencyStore(),
			onError: () => undefined,
			resolveActor: ({ request }) => ({
				id: "1",
				tenant: request.headers.get("x-tenant") ?? "a",
				type: "person",
			}),
			subjectResolver: { resolve: async () => ({ etag }) },
		},
	);
	const send = async (path: string, init: RequestInit) =>
		await server.fetch(new Request(`http://x.test${path}`, init));
	const act = async (query = "", tenant = "a") =>
		await send(`/n${query}`, {
			headers: { "idempotency-key": '"k"', "x-tenant": tenant },
			method: "POST",
		});

	return { act, runs, send };
};

test("the same key of two tenants is two keys", async () => {
	const { act, runs } = serve();
	expect(await (await act("", "a")).json()).toEqual({ run: 1 });
	expect(await (await act("", "b")).json()).toEqual({ run: 2 });
	expect(runs.count).toBe(2);
});

test("another query is another request", async () => {
	const { act, runs } = serve();
	expect((await act("?to=a")).status).toBe(200);
	expect((await act("?to=b")).status).toBe(422);
	expect(runs.count).toBe(1);
});

test("an answer that breaks the contract does not run the action again", async () => {
	const { act, runs } = serve('"1"', false);
	expect((await act()).status).toBe(500);
	expect((await act()).status).toBe(500);
	expect(runs.count).toBe(1);
});

test("a weak ETag never matches If-Match", async () => {
	const { runs, send } = serve('W/"1"');
	const response = await send("/n", {
		headers: { "if-match": 'W/"1"' },
		method: "PUT",
	});
	expect([response.status, runs.count]).toEqual([412, 0]);
});

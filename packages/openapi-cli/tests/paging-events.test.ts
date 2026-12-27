import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import {
	defineApi,
	defineEndpoint,
	defineEndpointGroup,
	defineEvent,
	definePagination,
	defineRequest,
	defineResponse,
	defineWebhook,
} from "@padosoft/openapi";
import { createImplementer, implement } from "@padosoft/openapi/server";
import { InfiniteQueryObserver, QueryClient } from "@tanstack/react-query";
import { z } from "zod";

import {
	agentGuide,
	defineConfig,
	generateFiles,
	typescriptClient,
} from "../src/index";

const pages = definePagination({
	request: { limit: "limit", offset: "offset" },
	response: { items: "rows", total: "total" },
	style: "offset",
});

const list = defineEndpoint({
	agent: { effect: "read", expose: true },
	description: "Lists the rows.",
	method: "GET",
	pagination: pages,
	path: "/",
	request: defineRequest({
		query: z.object({
			limit: z.coerce.number<number>().optional(),
			offset: z.coerce.number<number>().optional(),
		}),
	}),
	responses: {
		200: defineResponse({
			body: z.object({ rows: z.array(z.int()), total: z.int() }),
			description: "A page.",
		}),
	},
	summary: "List rows",
});

const add = defineEndpoint({
	agent: { effect: "write", expose: true },
	description: "Adds a row.",
	method: "POST",
	path: "/",
	responses: { 204: defineResponse({ description: "Added." }) },
	summary: "Add a row",
});

const rows = defineEndpointGroup({
	description: "Rows.",
	endpoints: { add, list },
	id: "rows",
	path: "/rows",
	title: "Rows",
});

const added = defineEvent({
	data: z.object({
		row: z.int().describe("The new row."),
		why: z.string().optional().describe("Why it was added."),
	}),
	description: "A row was added.",
	source: "urn:example:rows",
	// `rows.add` has no query, so it has nothing to make stale.
	touches: ["rows.list", "rows.add"],
	type: "com.example.row.added",
	version: 1,
});

const untouching = defineEvent({
	data: z.object({}),
	description: "Nothing to reload.",
	source: "urn:example:rows",
	type: "com.example.row.seen",
	version: 1,
});

const api = defineApi({
	description: "Rows.",
	events: [added, untouching],
	groups: [rows],
	title: "Rows",
	version: "1",
	webhooks: [
		defineWebhook({ description: "Sent for every row.", event: added }),
	],
});

const files = generateFiles(
	defineConfig({
		contract: api,
		outputs: [
			typescriptClient({
				contractImport: { module: "./contract", name: "api" },
				dir: ".",
				name: "RowsClient",
			}),
			agentGuide({ clientName: "RowsClient", file: "AGENTS.md" }),
		],
	}),
);
const dir = path.join(import.meta.dir, "generated-paging");

beforeAll(async () => {
	await rm(dir, { force: true, recursive: true });
	await mkdir(dir, { recursive: true });
	await Promise.all(
		[...files]
			.filter(([file]) => file.endsWith(".ts"))
			.map(([file, content]) =>
				writeFile(path.join(dir, path.basename(file)), content),
			),
	);
});

afterAll(async () => {
	await rm(dir, { force: true, recursive: true });
});

/** A server over five rows that notes the offsets it was asked for. */
const serve = () => {
	const offsets: number[] = [];
	const implementer = createImplementer<Record<string, never>>()(api);
	const app = implement(
		api,
		[
			implementer.handler("rows.add", ({ reply }) => reply(204)),
			implementer.handler("rows.list", ({ input, reply }) => {
				const { limit = 2, offset = 0 } = input.query;
				offsets.push(offset);
				return reply(200, {
					rows: [1, 2, 3, 4, 5].slice(offset, offset + limit),
					total: 5,
				});
			}),
		],
		{
			createContext: () => ({}),
			onError: () => undefined,
			resolveActor: () => ({ id: "1", type: "person" }),
		},
	);
	return {
		fetch: async (request: Request): Promise<Response> =>
			await app.fetch(request),
		offsets,
	};
};

const load = async () => {
	const { RowsClient } = await import(path.join(dir, "api-client.ts"));
	const { rowsPageQueries } = await import(path.join(dir, "rows-queries.ts"));
	const { invalidateFor } = await import(path.join(dir, "invalidate-for.ts"));
	const server = serve();
	const client = new RowsClient({
		baseUrl: "http://rows.test",
		fetch: server.fetch,
	});
	return { client, invalidateFor, rowsPageQueries, server };
};

test("offset pages are walked against a real server", async () => {
	const { client, server } = await load();
	const seen: number[] = [];
	for await (const row of client.rows.list().items()) {
		seen.push(row);
	}
	expect(seen).toEqual([1, 2, 3, 4, 5]);
	expect(server.offsets).toEqual([0, 2, 4]);

	const rest: number[] = [];
	for await (const row of client.rows
		.list({ query: { limit: 3, offset: 1 } })
		.items()) {
		rest.push(row);
	}
	expect(rest).toEqual([2, 3, 4, 5]);
});

// Without React: the observer is what `useInfiniteQuery` is made of, and
// rendering a component would need a DOM renderer that is not installed.
test("an infinite query loads every page and an event makes it stale", async () => {
	const { client, invalidateFor, rowsPageQueries, server } = await load();
	const queries = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	const observer = new InfiniteQueryObserver(
		queries,
		rowsPageQueries.list(client),
	);
	const stop = observer.subscribe(() => undefined);

	await observer.refetch();
	expect(observer.getCurrentResult().hasNextPage).toBe(true);
	await observer.fetchNextPage();
	const last = await observer.fetchNextPage();
	expect(last.hasNextPage).toBe(false);
	expect(last.data?.pages).toMatchObject([
		{ rows: [1, 2] },
		{ rows: [3, 4] },
		{ rows: [5] },
	]);

	const keys = invalidateFor("com.example.row.added.v1");
	expect(keys).toEqual([["rows", "list"]]);
	const before = server.offsets.length;
	for (const queryKey of keys) {
		await queries.invalidateQueries({ queryKey });
	}
	expect(server.offsets.slice(before)).toEqual([0, 2, 4]);
	expect(invalidateFor("com.example.row.seen.v1")).toEqual([]);
	expect(invalidateFor("toString")).toEqual([]);

	stop();
	queries.clear();
});

test("the generated files type-check", async () => {
	await writeFile(
		path.join(dir, "contract.ts"),
		`export { api } from "../paging-events.test";\n`,
	);
	await writeFile(
		path.join(dir, "tsconfig.json"),
		JSON.stringify({
			compilerOptions: { declaration: false, isolatedDeclarations: false },
			exclude: [],
			extends: "../tsconfig.json",
			include: ["*.ts"],
		}),
	);
	const check = Bun.spawnSync([
		"bunx",
		"tsc",
		"--noEmit",
		"-p",
		path.join(dir, "tsconfig.json"),
	]);
	expect(check.stdout.toString()).toBe("");
	expect(check.exitCode).toBe(0);
}, 30_000);

test("the guide lists the events", () => {
	const guide = files.get("AGENTS.md") ?? "";
	expect(guide).toContain("`invalidateFor(event.type)`");
	expect(guide).toContain(`## Events

### \`com.example.row.added.v1\`

A row was added.

- Source: \`urn:example:rows\`
- Sent as a webhook: Sent for every row.
- Makes stale: \`rows.list\`, \`rows.add\`
- \`data.row\`: The new row.
- \`data.why\` (optional): Why it was added.
`);
});

export { api };

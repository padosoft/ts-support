import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import {
	defineApi,
	defineEndpoint,
	defineEndpointGroup,
	defineResponse,
	defineStream,
} from "@padosoft/openapi";
import { buildApiModel } from "@padosoft/openapi/model";
import {
	createImplementer,
	createMemoryIdempotencyStore,
	implement,
} from "@padosoft/openapi/server";
import { InfiniteQueryObserver, QueryClient } from "@tanstack/react-query";
import { z } from "zod";

import { toPageFields } from "../src/generate/client-class";
import {
	checkContract,
	defineConfig,
	generateFiles,
	typescriptClient,
} from "../src/index";
import { featureLibrary } from "./sample-features-api";

const config = defineConfig({
	clientDir: "client",
	clientName: "LibraryClient",
	contract: featureLibrary,
	contractImport: {
		module: "../sample-features-api",
		name: "featureLibrary",
	},
	endpointsDir: "endpoints",
	handlersDir: "handlers",
	implementerImport: { module: "#implementer", name: "api" },
	serverUrl: "/api/v1",
});

/**
 * The expected files end in `.txt`, so the linter leaves generated code as it is.
 * Run with `UPDATE_EXPECTED=1` after a wanted change, then read the difference.
 */
const expectedDir = path.join(import.meta.dir, "expected-features");
/** The generated TypeScript, written for the type check and the server test. */
const dir = path.join(import.meta.dir, "generated-features");

const files = generateFiles(config);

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

test("generates the committed client for an API with every feature", async () => {
	expect([...files.keys()].toSorted()).toEqual([
		"AGENTS.md",
		"src/generated/api-client.ts",
		"src/generated/books-api.ts",
		"src/generated/books-queries.ts",
		"src/generated/live-api.ts",
		"src/generated/openapi.json",
	]);
	for (const [file, content] of files) {
		if (file.endsWith("openapi.json")) {
			continue;
		}
		const expected = Bun.file(
			path.join(expectedDir, `${path.basename(file)}.txt`),
		);
		if (process.env["UPDATE_EXPECTED"]) {
			await Bun.write(expected, content);
		}
		expect(content).toBe((await expected.text()).replaceAll("\r\n", "\n"));
	}
});

test("the client of an API with every feature type-checks", async () => {
	await writeFile(
		path.join(dir, "use.ts"),
		`import { LibraryClient } from "./api-client";
import { booksPageQueries, booksQueries } from "./books-queries";

const api = new LibraryClient({ baseUrl: "http://x" });
const book = { body: { id: "a" }, params: { id: "a" } };

export const run = async (): Promise<string[]> => {
	const changed = await api.books.update(book, {
		idempotencyKey: "k",
		ifMatch: '"1"',
	});
	// @ts-expect-error the ETag is required
	await api.books.update(book);
	const scan = await api.books.scan().wait();
	const cover = await api.books.render({ params: { id: "a" } }).waitForApproval();
	const ids: string[] = [String(scan.found), cover.url];
	for await (const item of api.books.list().items()) {
		ids.push(item.id);
	}
	for await (const event of api.live.watch()) {
		if (event.type === "changed") {
			ids.push(event.data.id);
		}
	}
	booksQueries.update(api);
	booksPageQueries.list(api);
	return "id" in changed ? [...ids, changed.id] : ids;
};
`,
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

const operation = (status: string, result: unknown) => ({
	cost: null,
	created_at: "2026-03-16T09:30:00Z",
	error: null,
	finished_at: null,
	id: "op_1",
	kind: "books.render",
	object: "operation" as const,
	progress: { percent: null },
	result,
	status,
});

const server = () => {
	const api = createImplementer<Record<string, never>>()(featureLibrary);
	const started = { ...operation("queued", null), result: null };
	const location = { headers: { location: "/operations/op_1" } };
	return implement(
		featureLibrary,
		[
			api.handler("books.create", ({ input, reply }) => reply(201, input.body)),
			api.handler("books.list", ({ input, reply }) =>
				reply(200, {
					items: [{ id: input.query.cursor ?? "first" }],
					next_cursor: input.query.cursor ? null : "second",
				}),
			),
			api.handler("books.render", ({ reply }) =>
				reply(202, { ...started, status: "queued" }, location),
			),
			api.handler("books.scan", ({ reply }) =>
				reply(202, { ...started, status: "queued" }, location),
			),
			api.handler("books.update", ({ input, reply }) =>
				reply(200, input.body, { headers: { etag: '"2"' } }),
			),
			api.handler("books.watch", ({ reply }) =>
				reply(200, async function* events() {
					yield { data: { id: "seen" }, id: "1", type: "changed" as const };
				}),
			),
			api.handler("live.watch", ({ reply }) =>
				reply(200, async function* events() {
					yield { data: { id: "seen" }, id: "1", type: "changed" as const };
				}),
			),
		],
		{
			createContext: () => ({}),
			idempotencyStore: createMemoryIdempotencyStore(),
			onError: () => undefined,
			policy: {
				decide: ({ actor }) =>
					actor?.type === "agent"
						? {
								decision: "ask",
								location: "/proposals/1",
								proposal: {
									object: "proposal",
									operation_url: null,
									status: "pending",
								},
							}
						: { decision: "allow" },
			},
			resolveActor: ({ request }) => ({
				id: "1",
				type: request.headers.has("x-agent") ? "agent" : "person",
			}),
			subjectResolver: {
				resolve: ({ endpoint }) =>
					endpoint.concurrency ? { etag: "1" } : undefined,
			},
		},
	);
};

test("the generated client works against the server of the definitions", async () => {
	const app = server();
	const sent: Request[] = [];
	// The application serves proposals and operations itself.
	const fetch = async (request: Request): Promise<Response> => {
		sent.push(request);
		const { pathname } = new URL(request.url);
		if (pathname === "/proposals/1") {
			return Response.json({
				object: "proposal",
				operation_url: "/operations/op_1",
				status: "approved",
			});
		}
		return pathname === "/operations/op_1"
			? Response.json(operation("succeeded", { found: 3, url: "c.png" }))
			: await app.fetch(request);
	};
	const { LibraryClient } = await import(path.join(dir, "api-client.ts"));
	const { booksPageQueries } = await import(path.join(dir, "books-queries.ts"));
	const baseUrl = "http://books.test";
	const api = new LibraryClient({ baseUrl, fetch });
	const book = { body: { id: "a" }, params: { id: "a" } };

	expect(await api.books.create({ body: { id: "n" } })).toEqual({ id: "n" });
	expect(sent.at(-1)?.headers.get("idempotency-key")).toBeTruthy();
	expect(await api.books.update(book, { ifMatch: '"1"' })).toEqual({ id: "a" });
	const stale = await api.books.update(book, { ifMatch: '"0"' }).safe();
	expect(stale.status ?? stale.error.status).toBe(412);

	const ids: string[] = [];
	for await (const item of api.books.list().items()) {
		ids.push(item.id);
	}
	expect(ids).toEqual(["first", "second"]);
	const pages = booksPageQueries.list(api);
	const signal = new AbortController().signal;
	const page = await pages.queryFn({ pageParam: null, signal });
	expect(pages.getNextPageParam(page, [page], null, [null])).toBe("second");
	// Without React: the observer is what `useInfiniteQuery` is made of.
	const queries = new QueryClient();
	const observer = new InfiniteQueryObserver(queries, pages);
	const stop = observer.subscribe(() => undefined);
	await observer.refetch();
	const loaded = await observer.fetchNextPage();
	expect(loaded.data?.pages).toMatchObject([
		{ items: [{ id: "first" }] },
		{ items: [{ id: "second" }] },
	]);
	expect(loaded.hasNextPage).toBe(false);
	stop();
	queries.clear();

	const events: string[] = [];
	for await (const event of api.live.watch()) {
		events.push(event.data.id);
		break;
	}
	expect(events).toEqual(["seen"]);

	expect(await api.books.scan().wait()).toEqual({ found: 3, url: "c.png" });
	const agent = new LibraryClient({
		baseUrl,
		fetch,
		headers: { "x-agent": "1" },
	});
	expect(
		await agent.books.render({ params: { id: "a" } }).waitForApproval(),
	).toEqual({ found: 3, url: "c.png" });
}, 30_000);

test("check names what the client cannot call", () => {
	const watch = defineEndpoint({
		agent: { expose: false },
		description: "x",
		method: "POST",
		path: "/watch",
		responses: {},
		stream: defineStream({ events: { seen: z.object({}) } }),
		summary: "x",
	});
	const read = defineEndpoint({
		agent: { expose: false },
		concurrency: "if_match",
		description: "x",
		method: "GET",
		path: "/read",
		responses: { 204: defineResponse({ description: "x" }) },
		summary: "x",
	});
	const model = buildApiModel(
		defineApi({
			description: "x",
			groups: [
				defineEndpointGroup({
					description: "x",
					endpoints: { read, watch },
					id: "a",
					path: "/a",
					title: "x",
				}),
			],
			title: "x",
			version: "1",
		}),
	);
	const { generator, options } = typescriptClient({ dir: "x", name: "C" });
	expect(
		generator
			.check?.(model, options)
			.map(({ endpoint, severity }) => [endpoint, severity]),
	).toEqual([
		["a.read", "warning"],
		["a.watch", "error"],
	]);
});

test("page fields come from every form of pagination", () => {
	const offset = {
		items: "rows",
		offset: "skip",
		style: "offset" as const,
		total: "count",
	};
	expect(
		toPageFields({
			items: "rows",
			limit: "take",
			offset: "skip",
			total: "count",
		}),
	).toEqual(offset);
	expect(
		toPageFields({
			request: { limit: "take", offset: "skip" },
			response: { items: "rows", total: "count" },
			style: "offset",
		}),
	).toEqual(offset);
});

test("check reads the new features without false findings", async () => {
	const findings = await checkContract(config);
	expect(
		findings.filter(({ message }) => message.includes("Response 202")),
	).toEqual([]);
	// The sample leaves these out: it has no limits, and `next_cursor` beside camelCase.
	expect(
		findings
			.filter(({ endpoint }) => endpoint === "books.list")
			.map(({ code }) => code),
	).toEqual([
		"missing_scopes",
		"missing_text_limit",
		"missing_page_limit",
		"field_case",
	]);
});

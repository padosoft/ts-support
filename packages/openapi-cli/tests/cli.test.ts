import { afterAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { AnySchema } from "@padosoft/openapi";
import {
	defineApi,
	defineBinary,
	defineEndpoint,
	defineEndpointGroup,
	definePagination,
	defineRequest,
	defineResponse,
} from "@padosoft/openapi";
import { createOpenApiDocument } from "@padosoft/openapi/document";
import { toJsonSchema } from "@valibot/to-json-schema";
import type { GenericSchema } from "valibot";
import { z } from "zod";
import { contract } from "../../openapi/tests/fixture";

import {
	checkContract,
	checkFiles,
	createEndpoint,
	createGroup,
	defineConfig,
	generateFiles,
} from "../src/index";

const config = defineConfig({
	clientDir: "client",
	clientName: "NotesClient",
	contract,
	contractImport: {
		module: "../../../openapi/tests/fixture",
		name: "contract",
	},
	// SAFETY: this converter only receives schemas whose vendor is "valibot".
	converters: {
		valibot: (schema: unknown) => ({
			...toJsonSchema(schema as GenericSchema),
		}),
	},
	endpointsDir: "endpoints",
	handlersDir: "handlers",
	implementerImport: { module: "#implementer", name: "api" },
	serverUrl: "/api/v1",
	testFile: ({ file, folder, group, name }) => ({
		content: `test.todo("${group}.${name}");\n`,
		path: `tests/${folder}/${file}.test.ts`,
	}),
});

const root = await mkdtemp(path.join(tmpdir(), "openapi-cli-"));

afterAll(async () => {
	await rm(root, { force: true, recursive: true });
});

test("generated client type-checks and documents every method", async () => {
	const dir = path.join(import.meta.dir, "generated");
	await rm(dir, { force: true, recursive: true });
	await mkdir(dir, { recursive: true });
	const files = generateFiles(config);
	for (const [file, content] of files) {
		if (file.endsWith(".ts")) {
			await writeFile(path.join(dir, path.basename(file)), content);
		}
	}
	const client = files.get("src/generated/notes-api.ts") ?? "";
	expect(client).toContain("* Update a note.");
	expect(client).toContain("@throws {ApiError} `noteNotFound` (404)");
	expect(client).toContain("await api.notes.update({");
	expect(files.get("AGENTS.md")).toContain("### `notes.tags.create`");

	const { NotesClient } = await import(path.join(dir, "api-client.ts"));
	const api = new NotesClient({
		baseUrl: "http://test",
		fetch: async (request: Request) =>
			Response.json({ items: [{ id: request.url, text: "x" }] }),
	});
	expect(await api.notes.list({ query: { tags: ["a", "b"] } })).toEqual({
		items: [{ id: "http://test/notes?tags=a&tags=b", text: "x" }],
	});

	const consumer = path.join(dir, "consumer.ts");
	await writeFile(
		consumer,
		`import { useQuery } from "@tanstack/react-query";
import { NotesClient } from "./api-client";
import { notesQueries } from "./notes-queries";
const api = new NotesClient({ baseUrl: "" });
export const text: string = (await api.notes.list()).items[0]?.text ?? "";
export const useNotes = () => useQuery(notesQueries.list(api)).data?.items[0]?.id satisfies string | undefined;
const result = await api.notes.update({ body: { text: "" }, params: { id: "" } }).safe();
if (result.error?.name === "ApiError" && result.error.is("noteNotFound")) {
	result.error.problem.details?.id satisfies string | undefined;
}
// @ts-expect-error the body is required
api.notes.update({ params: { id: "" } });
`,
	);
	await writeFile(
		path.join(dir, "tsconfig.json"),
		JSON.stringify({
			extends: "../tsconfig.json",
			compilerOptions: { declaration: false, isolatedDeclarations: false },
			exclude: [],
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
	await rm(dir, { force: true, recursive: true });
}, 30_000);

test("check explains what is wrong and how to fix it", async () => {
	const bad = defineEndpoint({
		agent: { effect: "read", expose: true },
		description: "Same",
		method: "POST",
		path: "/",
		request: defineRequest({ query: z.object({ ids: z.array(z.string()) }) }),
		responses: {
			200: defineResponse({
				body: z.object({ a: z.string() }),
				description: "x",
			}),
		},
		scopes: ["admin"],
		summary: "Same",
	});
	const group = defineEndpointGroup({
		description: "x",
		endpoints: { bad },
		id: "bad",
		path: "/bad",
		title: "x",
	});
	const findings = await checkContract({
		...config,
		contract: defineApi({
			description: "x",
			groups: [group],
			title: "x",
			version: "1",
		}),
	});
	const problems = findings
		.filter(({ endpoint }) => endpoint === "bad.bad")
		.map(({ message }) => message);
	expect(problems.join("\n")).toContain("repeats the summary");
	expect(problems.join("\n")).toContain("field query.ids has no description");
	expect(problems.join("\n")).toContain('scope "admin" is not declared');
	expect(problems.join("\n")).toContain('agent effect "read"');
	expect(problems.join("\n")).toContain('"ids" is a list');
	expect(problems.join("\n")).toContain("Response 200 has no example");
});

test("scaffolded files land where check expects them", async () => {
	await createGroup(config, root, "reports");
	await createEndpoint(config, root, "reports", "listOpen");
	const index = await Bun.file(
		path.join(root, "endpoints/reports/index.ts"),
	).text();
	expect(index).toContain("listOpen: listOpenReports,");
	const handler = await Bun.file(
		path.join(root, "handlers/reports/list-open.handler.ts"),
	).text();
	expect(handler).toContain('import { api } from "#implementer";');
	expect(
		await Bun.file(path.join(root, "tests/reports/list-open.test.ts")).text(),
	).toContain("reports.listOpen");
	await expect(
		createEndpoint(config, root, "reports", "listOpen"),
	).rejects.toThrow();
	await expect(createGroup(config, root, "Bad-name")).rejects.toThrow(
		"camelCase",
	);
	const findings = await checkFiles(config, root);
	expect(findings.map(({ file }) => file)).toContain(
		"endpoints/reports/list-open.endpoint.ts",
	);
	expect(findings.map(({ file }) => file)).toContain(
		"handlers/notes/update.handler.ts",
	);
	expect(findings.filter(({ code }) => code === "endpoints_per_file")).toEqual(
		[],
	);
});

/** Problems and fixes found in an API whose only endpoint answers with this body. */
const checkResponse = async (body: AnySchema): Promise<string> => {
	const endpoint = defineEndpoint({
		agent: { expose: false },
		description: "Returns it.",
		method: "GET",
		path: "/",
		responses: { 200: defineResponse({ body, description: "x" }) },
		summary: "Get it",
	});
	const group = defineEndpointGroup({
		description: "x",
		endpoints: { get: endpoint },
		id: "x",
		path: "/x",
		title: "x",
	});
	const findings = await checkContract({
		...config,
		contract: defineApi({
			description: "x",
			groups: [group],
			title: "x",
			version: "1",
		}),
	});
	return findings.map(({ fix, message }) => `${message} ${fix}`).join("\n");
};

test("check refuses responses that change between handler and client", async () => {
	expect(await checkResponse(z.object({ at: z.date() }))).toContain(
		"a string in ISO format",
	);
	const transformed = z.string().transform((text) => text.length);
	expect(await checkResponse(z.object({ size: transformed }))).toContain(
		"not plain JSON",
	);
	expect(
		await checkResponse(z.object({ size: z.number().default(1) })),
	).toContain("accepts one shape and returns another");
	const plain = z.object({ inner: z.object({ at: z.iso.datetime() }) });
	expect(await checkResponse(plain)).not.toContain("schema of response");
});

test("generated uploads name the accepted media types", () => {
	const upload = defineEndpoint({
		agent: { expose: false },
		description: "x",
		method: "POST",
		path: "/",
		request: defineRequest({
			body: defineBinary({ contentTypes: ["application/octet-stream"] }),
		}),
		responses: {},
		summary: "x",
	});
	const group = defineEndpointGroup({
		description: "x",
		endpoints: { upload },
		id: "files",
		path: "/files",
		title: "x",
	});
	const files = generateFiles({
		...config,
		contract: defineApi({
			description: "x",
			groups: [group],
			title: "x",
			version: "1",
		}),
	});
	expect(files.get("src/generated/files-api.ts")).toContain(
		'"contentTypes":["application/octet-stream"]',
	);
});

const checkPaging = async (query: z.ZodType, body: z.ZodType) => {
	const list = defineEndpoint({
		agent: { expose: false },
		description: "x",
		method: "GET",
		pagination: definePagination({
			items: "items",
			limit: "limit",
			offset: "offset",
			total: "total",
		}),
		path: "/",
		request: defineRequest({ query }),
		responses: { 200: defineResponse({ body, description: "x" }) },
		summary: "Get it",
	});
	const paged = defineApi({
		description: "x",
		groups: [
			defineEndpointGroup({
				description: "x",
				endpoints: { list },
				id: "x",
				path: "/x",
				title: "x",
			}),
		],
		title: "x",
		version: "1",
	});
	const findings = await checkContract({ ...config, contract: paged });
	return {
		document: createOpenApiDocument(paged),
		problems: findings
			.map(({ message }) => message)
			.filter((message) => message.includes("paged")),
	};
};

test("check finds what a paged endpoint lacks, and OpenAPI shows its paging", async () => {
	const good = await checkPaging(
		z.object({ limit: z.coerce.number(), offset: z.coerce.number() }),
		z.object({ items: z.array(z.string()), total: z.int() }),
	);
	expect(good.problems).toEqual([]);
	expect(good.document.paths["/x"]?.["get"]).toMatchObject({
		"x-pagination": { items: "items", limit: "limit" },
	});
	const bad = await checkPaging(
		z.object({ limit: z.coerce.number() }),
		z.object({ items: z.string() }),
	);
	expect(bad.problems).toEqual([
		'A paged endpoint needs the number "offset" in the query.',
		'A paged endpoint needs the list "items" in response 200.',
		'A paged endpoint needs the number "total" in response 200.',
	]);
});

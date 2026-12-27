import { afterAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
	type Contract,
	defineApi,
	defineBinary,
	defineEndpointGroup,
	defineError,
	defineEvent,
	definePagination,
	defineRequest,
	defineResponse,
	defineStream,
} from "@padosoft/openapi";
import { buildApiModel } from "@padosoft/openapi/model";
import { z } from "zod";

import {
	type GeneratedFile,
	type LaravelServerOptions,
	laravelServer,
	laravelServerGenerator,
	runGenerate,
} from "../src/index";
import { laravelLibrary, laravelLibraryOptions } from "./laravel-sample-api";
import { hostile, one, PROBE, php, read204 } from "./php-cases";

const root = await mkdtemp(path.join(tmpdir(), "openapi-laravel-"));

afterAll(async () => {
	await rm(root, { force: true, recursive: true });
});

const handlers = { dir: "app/Http/Api", namespace: "App\\Http\\Api" };
const options = { ...laravelLibraryOptions, handlers };
const generate = (): readonly GeneratedFile[] =>
	laravelServerGenerator.generate(buildApiModel(laravelLibrary), options);

const read = (name: string) => Bun.file(path.join(root, name)).text();

test("the files of the sample API are as expected", async () => {
	const update = process.env["UPDATE_EXPECTED"] === "1";
	const files = generate();
	for (const { content, path: name } of files) {
		const golden = Bun.file(
			path.join(import.meta.dir, "expected-laravel", `${name}.txt`),
		);
		if (update) {
			await golden.write(content);
		}
		expect(content, name).toBe(await golden.text());
		expect(content).not.toContain("\r");
	}
	const stored = new Bun.Glob("**/*.txt").scanSync({
		cwd: path.join(import.meta.dir, "expected-laravel"),
		dot: true,
	});
	expect([...stored].length).toBe(files.length);
	expect(generate().map(({ content }) => content)).toEqual(
		files.map(({ content }) => content),
	);
});

test("a second run writes nothing and leaves scaffolds alone", async () => {
	const project = {
		config: {
			contract: laravelLibrary,
			outputs: [
				laravelServer({
					...options,
					dir: ".",
					generatedDir: "generated",
				}),
			],
		},
		exportName: "api",
		root,
	};
	const first = await runGenerate(project);
	const scaffold = "app/Http/Api/Books/CreateBook.php";
	expect(first.written).toContain(scaffold);
	expect(first.written).toContain("app/Http/Api/Books/CreateBookTest.php");
	expect(await read("generated/manifest.json")).not.toContain("app/Http");

	await Bun.write(path.join(root, scaffold), "<?php // mine\n");
	const schema = "generated/json-schemas/Book.json";
	const before = await read(schema);
	const second = await runGenerate(project);
	expect(second.skipped).toContain(scaffold);
	expect(second.removed).toEqual([]);
	expect(await read(schema)).toBe(before);
	expect(await read(scaffold)).toBe("<?php // mine\n");
});

const codesOf = (
	api: Parameters<typeof buildApiModel>[0],
	chosen: Parameters<typeof laravelServerGenerator.generate>[1] = {
		namespace: "App\\Api",
	},
) => {
	const model = buildApiModel(api);
	// What cannot be written well is reported, and never throws.
	laravelServerGenerator.generate(model, chosen);
	return (laravelServerGenerator.check?.(model, chosen) ?? []).map(
		({ code }) => code,
	);
};

test("the sample has no findings", () => {
	expect(codesOf(laravelLibrary, laravelLibraryOptions)).toEqual([]);
});

const send = (body: z.ZodType, changes: object = {}) =>
	read204("/", {
		agent: { expose: false },
		method: "POST",
		request: defineRequest({ body }),
		...changes,
	});

const fail = (code: string, details?: z.ZodType) =>
	defineError({
		code,
		description: code,
		...(details ? { details } : undefined),
		resolution: "Try again.",
		status: 409,
	});

const item = z.object({ a: z.string() });
const paged = { limit: z.coerce.number<number>().optional() };

const event = (type: string, data: z.ZodType = item, version = 1) =>
	defineEvent({
		data,
		description: "Happened.",
		source: "urn:check",
		type,
		version,
	});

/** One definition for each thing that the generator reports. */
const CASES: readonly (readonly [
	name: string,
	code: string,
	api: Contract,
	options?: Partial<LaravelServerOptions>,
])[] = [
	[
		"a group with the name of an output folder",
		"reserved_name",
		one("schemas", { get: read204("/") }),
	],
	[
		"a group with a reserved word as name",
		"reserved_name",
		one("list", { get: read204("/") }),
	],
	[
		"an endpoint called errors",
		"reserved_name",
		one("things", { get: read204("/") }),
		{ classNames: { "things.get": "Errors" } },
	],
	[
		"a path parameter Laravel does not take",
		"reserved_name",
		one("things", {
			get: read204("/{a_very_long_parameter_name_of_a_record}", {
				request: defineRequest({
					params: z.object({
						a_very_long_parameter_name_of_a_record: z.string(),
					}),
				}),
			}),
		}),
	],
	[
		"a field without a PHP name",
		"reserved_name",
		one("things", { send: send(z.object({ this: z.string() })) }),
	],
	[
		"two endpoints with one PHP name",
		"name_clash",
		one("things", {
			list: read204("/a"),
			listThings: read204("/b"),
		}),
	],
	[
		"two groups with one PHP name",
		"name_clash",
		defineApi({
			description: "Checks.",
			groups: ["someThings", "somethings"].map((id, index) =>
				defineEndpointGroup({
					description: "Checks.",
					endpoints: { get: read204("/") },
					id,
					path: `/${index}`,
					title: id,
				}),
			),
			title: "Check",
			version: "1",
		}),
	],
	[
		"two server rules with one method",
		"name_clash",
		one("things", {
			send: send(z.object({ a: z.string(), b: z.string() }), {
				serverRules: ["/body/a", "/body/b"],
			}),
		}),
		{ ruleNames: { "things.send": { "/body/a": "x_y", "/body/b": "xY" } } },
	],
	[
		"two fields with one property",
		"name_clash",
		one("things", {
			send: send(z.object({ user_id: z.string(), userId: z.string() })),
		}),
	],
	[
		"two schemas with one class name",
		"name_clash",
		one("things", {
			send: send(
				z.object({
					a: item.meta({ id: "SomeItem" }),
					b: z.object({ b: z.string() }).meta({ id: "some_item" }),
				}),
			),
		}),
	],
	[
		"two errors with one class name",
		"name_clash",
		one("things", {
			a: read204("/a", { errors: [fail("not_here")] }),
			b: read204("/b", { errors: [fail("notHere")] }),
		}),
	],
	[
		"a scaffold in the generated folder",
		"name_clash",
		one("things", { get: read204("/") }),
		{
			generatedDir: "generated",
			handlers: { dir: "generated/app", namespace: "App\\Http" },
		},
	],
	[
		"a stream",
		"unsupported_by_php",
		one("things", {
			watch: read204("/", {
				responses: {},
				stream: defineStream({ events: { changed: item } }),
			}),
		}),
	],
	[
		"a file as body",
		"unsupported_by_php",
		one("things", {
			send: read204("/", {
				method: "POST",
				request: defineRequest({
					body: defineBinary({ contentTypes: ["image/png"] }),
				}),
			}),
		}),
	],
	[
		"a file as answer",
		"unsupported_by_php",
		one("things", {
			get: read204("/", {
				responses: {
					200: defineResponse({
						body: defineBinary({ contentTypes: ["image/png"] }),
						description: "A file.",
					}),
				},
			}),
		}),
	],
	[
		"a cookie",
		"unsupported_by_php",
		one("things", {
			get: read204("/", {
				request: defineRequest({ cookies: z.object({ a: z.string() }) }),
			}),
		}),
	],
	[
		"offset pages",
		"unsupported_by_php",
		one("things", {
			list: read204("/", {
				pagination: definePagination({
					request: { limit: "limit", offset: "offset" },
					response: { items: "items", total: "total" },
					style: "offset",
				}),
				request: defineRequest({
					query: z.object({
						...paged,
						offset: z.coerce.number<number>().optional(),
					}),
				}),
				responses: {
					200: defineResponse({
						body: z.object({ items: z.array(z.string()), total: z.number() }),
						description: "A page.",
					}),
				},
			}),
		}),
	],
	[
		"an object in the query",
		"unsupported_by_php",
		one("things", {
			get: read204("/", {
				request: defineRequest({ query: z.object({ filter: item }) }),
			}),
		}),
	],
	[
		"an intersection in a request",
		"unsupported_by_php",
		one("things", {
			send: send(
				z.intersection(item.meta({ id: "Named" }), z.object({ b: z.string() })),
			),
		}),
	],
	[
		"a pattern PHP does not have",
		"unsupported_by_php",
		one("things", {
			send: send(z.object({ a: z.string().regex(/^\u0041$/u) })),
		}),
	],
	[
		"details that are not an object",
		"unsupported_by_php",
		one("things", {
			get: read204("/", { errors: [fail("bad", z.string())] }),
		}),
	],
	[
		"two events with one class name",
		"name_clash",
		one(
			"things",
			{},
			{ events: [event("a.note.saved"), event("b.note.saved")] },
		),
	],
	[
		"an event with a reserved word as name",
		"reserved_name",
		one("things", {}, { events: [event("a.note.saved")] }),
		{ classNames: { "a.note.saved.v1": "List" } },
	],
	[
		"a pattern PHP does not have in an event",
		"unsupported_by_php",
		one(
			"things",
			{},
			{
				events: [
					event("a.note.saved", z.object({ a: z.string().regex(/^\u0041$/u) })),
				],
			},
		),
	],
	[
		"paths of two route files that overlap",
		"unsupported_by_php",
		defineApi({
			description: "Checks.",
			groups: (
				[
					["a", "/{id}", "/x"],
					["b", "/new", "/x"],
				] as const
			).map(([id, at, base]) =>
				defineEndpointGroup({
					description: "Checks.",
					endpoints: {
						get: read204(at, {
							request: at.includes("{")
								? defineRequest({ params: z.object({ id: z.string() }) })
								: undefined,
						}),
					},
					id,
					path: base,
					title: id,
				}),
			),
			title: "Check",
			version: "1",
		}),
	],
	[
		"If-Match without a record",
		"unknown_subject",
		one("things", {
			replace: read204("/", { concurrency: "if_match", method: "PUT" }),
		}),
	],
	[
		"a subject with a parameter the path does not have",
		"unknown_subject",
		one("things", { get: read204("/") }),
		{ subjects: { "things.get": { kind: "thing", parameter: "id" } } },
	],
];

// Every row has four values: with fewer, the runner passes its `done` as the last one.
test.each(
	CASES.map(
		([name, code, api, chosen = {}]) => [name, code, api, chosen] as const,
	),
)("%s is reported", (_, code, api, chosen) => {
	expect(codesOf(api, { namespace: "App\\Api", ...chosen })).toContain(code);
});

test("the record of If-Match on a nested path is said aloud", () => {
	const api = one("books", {
		cover: read204("/{book_id}/cover", {
			concurrency: "if_match",
			method: "PUT",
			request: defineRequest({ params: z.object({ book_id: z.string() }) }),
		}),
	});
	const model = buildApiModel(api);
	const options = { namespace: "App\\Api" };
	expect(laravelServerGenerator.check?.(model, options)).toEqual([
		expect.objectContaining({
			code: "assumed_subject",
			endpoint: "books.cover",
			message:
				"books.cover: `If-Match` is checked against the `book` named by `{book_id}`.",
			severity: "warning",
		}),
	]);
	const subjects = {
		"books.cover": { kind: "cover", parameter: "book_id" },
	};
	expect(
		laravelServerGenerator.check?.(model, { ...options, subjects }),
	).toEqual([]);
});

test.skipIf(!php)(
	"text of a definition never becomes PHP code",
	async () => {
		const files = laravelServerGenerator
			.generate(buildApiModel(hostile), {
				handlers,
				namespace: "App\\Api",
			})
			.filter(({ path: name }) => name.endsWith(".php"));
		expect(files.length).toBeGreaterThan(5);
		const written: string[] = [];
		for (const { content, path: name } of files) {
			const target = path.join(root, "hostile", name);
			await Bun.write(target, content);
			written.push(target);
		}
		const probe = path.join(root, "probe.php");
		await Bun.write(probe, PROBE);
		const run = Bun.spawnSync([php ?? "", probe, ...written]);
		expect(run.stderr.toString() + run.stdout.toString()).toBe("");
		expect(run.exitCode).toBe(0);
		for (const file of written) {
			const lint = Bun.spawnSync([php ?? "", "-l", file]);
			expect(lint.exitCode, lint.stdout.toString()).toBe(0);
		}
	},
	60_000,
);

test("an event gets a class, a handler and a schema that stands alone", () => {
	const node = z.object({
		name: z.string(),
		get children() {
			return z.array(node).optional();
		},
	});
	const api = one(
		"things",
		{},
		{
			events: [
				event("com.example.tree.grown", node, 2),
				event("com.example.note.saved", z.record(z.string(), z.string())),
			],
		},
	);
	const files = new Map(
		laravelServerGenerator
			.generate(buildApiModel(api), {
				namespace: "App\\Api",
				schemaBase: "https://api.example/schemas/",
			})
			.map(({ content, path: name }) => [name, content]),
	);
	expect(files.get("Events/TreeGrownV2.php")).toContain(
		"public const DATA_SCHEMA = 'https://api.example/schemas/events/tree-grown.v2.json';",
	);
	expect(files.has("Events/TreeGrownV2Handler.php")).toBe(true);
	// Data without named fields has no class.
	expect(files.get("Events/NoteSaved.php")).toContain(
		"public function __construct(public stdClass $data) {}",
	);
	for (const [name, content] of files) {
		if (name.startsWith("json-schemas/events/")) {
			const references = content.matchAll(/"\$ref": "([^"]*)"/gu);
			for (const [, reference] of references) {
				expect(reference).toStartWith("#");
			}
		}
	}
});

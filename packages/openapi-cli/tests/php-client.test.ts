import { afterAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
	type Contract,
	defineBinary,
	definePagination,
	defineRequest,
	defineResponse,
	defineStream,
} from "@padosoft/openapi";
import { buildApiModel } from "@padosoft/openapi/model";
import { z } from "zod";

import { phpClientGenerator } from "../src/index";
import { laravelLibrary, laravelLibraryOptions } from "./laravel-sample-api";
import { hostile, one, PROBE, php, read204 } from "./php-cases";

const root = await mkdtemp(path.join(tmpdir(), "openapi-php-client-"));

afterAll(async () => {
	await rm(root, { force: true, recursive: true });
});

/** The namespace of the copy that `padosoft/laravel-openapi` tests. */
const options = {
	classNames: laravelLibraryOptions.classNames ?? {},
	namespace: "Padosoft\\OpenApi\\Tests\\Feature\\Client\\Library",
};

test("the files of the sample API are as expected", async () => {
	const update = process.env["UPDATE_EXPECTED"] === "1";
	const model = buildApiModel(laravelLibrary);
	const files = phpClientGenerator.generate(model, options);
	expect(phpClientGenerator.check?.(model, options)).toEqual([]);
	const golden = path.join(import.meta.dir, "expected-php-client");
	for (const { content, path: name } of files) {
		const file = Bun.file(path.join(golden, `${name}.txt`));
		if (update) {
			await file.write(content);
		}
		expect(content, name).toBe(await file.text());
		expect(content).not.toContain("\r");
	}
	const stored = new Bun.Glob("**/*.txt").scanSync({ cwd: golden });
	expect([...stored].length).toBe(files.length);
	expect(phpClientGenerator.generate(model, options)).toEqual(
		expect.arrayContaining(
			files.map(({ content }) => expect.objectContaining({ content })),
		),
	);
});

const findingsOf = (api: Contract) => {
	const model = buildApiModel(api);
	const chosen = { namespace: "App\\Api" };
	// What cannot be written well is reported, and never throws.
	const files = phpClientGenerator.generate(model, chosen);
	return { files, findings: phpClientGenerator.check?.(model, chosen) ?? [] };
};

const file = () => defineBinary({ contentTypes: ["image/png"] });

/** An endpoint the client cannot call, beside one that it can. */
const UNSUPPORTED: readonly (readonly [name: string, api: Contract])[] = [
	[
		"a stream",
		one("things", {
			get: read204("/a"),
			watch: read204("/b", {
				responses: {},
				stream: defineStream({
					events: { changed: z.object({ a: z.string() }) },
				}),
			}),
		}),
	],
	[
		"a file as body",
		one("things", {
			get: read204("/a"),
			send: read204("/b", {
				method: "POST",
				request: defineRequest({ body: file() }),
			}),
		}),
	],
	[
		"a file as answer",
		one("things", {
			get: read204("/a"),
			picture: read204("/b", {
				responses: {
					200: defineResponse({ body: file(), description: "A file." }),
				},
			}),
		}),
	],
	[
		"a cookie",
		one("things", {
			get: read204("/a"),
			other: read204("/b", {
				request: defineRequest({ cookies: z.object({ a: z.string() }) }),
			}),
		}),
	],
	[
		"an object in the query",
		one("things", {
			get: read204("/a"),
			search: read204("/b", {
				request: defineRequest({
					query: z.object({ filter: z.object({ a: z.string() }) }),
				}),
			}),
		}),
	],
];

test.each(UNSUPPORTED)(
	"%s has no method, and the rest is generated",
	(_, api) => {
		const { files, findings } = findingsOf(api);
		expect(findings).toEqual([
			expect.objectContaining({
				code: "unsupported_by_php",
				severity: "warning",
			}),
		]);
		const group = files.find(({ path: name }) =>
			name.endsWith("ThingsApi.php"),
		);
		expect(group?.content.match(/public function (?!__)\w+/gu)).toEqual([
			"public function get",
		]);
	},
);

test("offset pages are read one at a time, and it is said", () => {
	const { files, findings } = findingsOf(
		one("things", {
			list: read204("/", {
				pagination: definePagination({
					request: { limit: "limit", offset: "offset" },
					response: { items: "items", total: "total" },
					style: "offset",
				}),
				request: defineRequest({
					query: z.object({
						limit: z.coerce.number<number>().optional(),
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
	);
	expect(findings.map(({ code, severity }) => [code, severity])).toEqual([
		["unsupported_by_php", "warning"],
	]);
	const group = files.find(({ path: name }) => name.endsWith("ThingsApi.php"));
	expect(group?.content).toContain("public function list(");
	expect(group?.content).not.toContain("Pages");
});

test("two endpoints with one method are refused", () => {
	const { findings } = findingsOf(
		one("things", { list: read204("/a"), listThings: read204("/b") }),
	);
	expect(findings.map(({ code }) => code)).toContain("name_clash");
});

test.skipIf(!php)(
	"text of a definition never becomes PHP code",
	async () => {
		const written: string[] = [];
		for (const { content, path: name } of phpClientGenerator.generate(
			buildApiModel(hostile),
			{ namespace: "App\\Api" },
		)) {
			const target = path.join(root, "hostile", name);
			await Bun.write(target, content);
			written.push(target);
		}
		expect(written.length).toBeGreaterThan(3);
		const probe = path.join(root, "probe.php");
		await Bun.write(probe, PROBE);
		const run = Bun.spawnSync([php ?? "", probe, ...written]);
		expect(run.stderr.toString() + run.stdout.toString()).toBe("");
		expect(run.exitCode).toBe(0);
		for (const target of written) {
			const lint = Bun.spawnSync([php ?? "", "-l", target]);
			expect(lint.exitCode, lint.stdout.toString()).toBe(0);
		}
	},
	60_000,
);

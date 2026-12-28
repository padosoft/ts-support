import { afterAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
	defineApi,
	defineError,
	defineEvent,
	definePagination,
	defineRequest,
	defineResponse,
	defineStream,
} from "@padosoft/openapi";
import { untrustedText } from "@padosoft/openapi/validation/zod";
import { z } from "zod";

import {
	checkContract,
	checkFiles,
	laravelServer,
	PAGES,
	runCheck,
} from "../src/index";
import {
	answer,
	api,
	body,
	check,
	codesOf,
	endpoint,
	one,
} from "./check-helpers";
import { CASES } from "./diff-cases";

const root = await mkdtemp(path.join(tmpdir(), "openapi-codes-"));

afterAll(async () => {
	await rm(root, { force: true, recursive: true });
});

/** A project on disk with one group, so that the file rules have something to read. */
const files = async (
	name: string,
	written: Readonly<Record<string, string>>,
): Promise<string[]> => {
	const dir = path.join(root, name);
	await mkdir(dir, { recursive: true });
	for (const [file, content] of Object.entries(written)) {
		await mkdir(path.dirname(path.join(dir, file)), { recursive: true });
		await writeFile(path.join(dir, file), content);
	}
	return codesOf(
		await checkFiles(
			{
				clientDir: "client",
				clientName: "C",
				contract: api({ get: endpoint() }),
				contractImport: { module: "../api", name: "api" },
			},
			dir,
		),
	);
};

const fileCodes = (): Promise<string[]> =>
	files("files", {
		"client/src/generated/api-client.ts": "old",
		"client/src/generated/gone.ts": "old",
		"src/endpoints/things/extra.endpoint.ts": "defineEndpoint( defineEndpoint(",
		"src/handlers/things/extra.handler.ts": "",
	});

/** What the Laravel server reports for one group of endpoints. */
const php = async (
	endpoints: Record<string, ReturnType<typeof endpoint>>,
): Promise<string[]> =>
	codesOf(
		await runCheck({
			config: {
				contract: api(endpoints),
				endpointsDir: "none",
				handlersDir: false,
				outputs: [laravelServer({ dir: "server", namespace: "App\\Api" })],
			},
			exportName: "api",
			root,
		}),
	);

/** How each code of `openapi check` happens. A new code needs a line here. */
const TRIGGERS: Readonly<Record<string, () => Promise<string[]>>> = {
	agent_effect_mismatch: () =>
		one({ agent: { effect: "read", expose: true }, method: "PUT" }),
	assumed_subject: () =>
		php({
			cover: endpoint({
				concurrency: "if_match",
				method: "PUT",
				path: "/{id}/cover",
				request: defineRequest({ params: z.object({ id: z.string() }) }),
			}),
		}),
	closed_enum_response: () => one(answer(z.object({ s: z.enum(["a", "b"]) }))),
	code_case: () =>
		one({
			errors: [
				defineError({
					code: "not_here",
					description: "x",
					resolution: "x",
					status: 404,
				}),
			],
		}),
	endpoints_per_file: fileCodes,
	field_case: () => one(body(z.object({ created_at: z.string() }))),
	invalid_allow: () =>
		one({ allow: [{ code: "missing_concurrency", reason: "" }] }),
	invalid_description: () => one({ description: "Get it" }),
	invalid_example: () => one(answer(z.object({ a: z.string() }), { a: 1 })),
	invalid_summary: () => one({ summary: "Get it." }),
	missing_agent_describe: () =>
		one({ agent: { effect: "write", expose: true }, method: "PUT" }),
	missing_array_limit: () =>
		one(body(z.object({ a: z.array(z.int()).describe("x") }))),
	missing_concurrency: () => one({ method: "DELETE" }),
	missing_endpoint_file: fileCodes,
	missing_example: () => one(answer(z.object({ a: z.int() }))),
	missing_field_description: () => one(body(z.object({ a: z.int() }))),
	missing_handler_file: fileCodes,
	missing_idempotency: () =>
		one({
			method: "POST",
			responses: { 201: defineResponse({ description: "Made." }) },
		}),
	missing_page_field: () =>
		one({
			pagination: definePagination({
				items: "items",
				limit: "limit",
				offset: "offset",
				total: "total",
			}),
		}),
	missing_page_limit: () =>
		one({
			pagination: definePagination({
				items: "items",
				limit: "limit",
				offset: "offset",
				total: "total",
			}),
		}),
	missing_scopes: () => one({ scopes: [] }),
	missing_text_limit: () => one(body(z.object({ a: z.string() }))),
	name_clash: () =>
		php({ list: endpoint(), listThings: endpoint({ path: "/all" }) }),
	opaque_rule: () =>
		one(body(z.object({ a: z.string().max(5).refine(Boolean) })), {
			languages: ["php"],
		}),
	opaque_rules_unchecked: () => {
		const other = {
			"~standard": {
				jsonSchema: {
					input: () => ({ type: "object" }),
					output: () => ({ type: "object" }),
				},
				validate: (value: unknown) => ({ value }),
				vendor: "other",
				version: 1 as const,
			},
		};
		return one(
			{ method: "POST", request: defineRequest({ body: other }) },
			{ languages: ["php"] },
		);
	},
	outdated_generated_file: fileCodes,
	personal_email_in_example: () =>
		one(answer(z.object({ a: z.string() }), { a: "jo@company.io" })),
	placeholder_text: () => one({ description: "TODO: write it" }),
	query_array_not_declared: () =>
		one({
			request: defineRequest({ query: z.object({ a: z.array(z.string()) }) }),
		}),
	reserved_name: async () =>
		codesOf(
			await runCheck({
				config: {
					clientDir: "client",
					clientName: "C",
					contract: api({ all: endpoint() }),
					contractImport: { module: "../api", name: "api" },
					endpointsDir: "none",
					handlersDir: false,
				},
				exportName: "api",
				root,
			}),
		),
	unknown_subject: () =>
		php({ replace: endpoint({ concurrency: "if_match", method: "PUT" }) }),
	unknown_touched_endpoint: async () => {
		const contract = defineApi({
			description: "x",
			events: [
				defineEvent({
					data: z.object({}),
					description: "x",
					source: "urn:example:things",
					touches: ["things.none"],
					type: "com.example.thing.saved",
					version: 1,
				}),
			],
			groups: [],
			title: "x",
			version: "1",
		});
		return codesOf(await checkContract({ contract }));
	},
	unsupported_by_client: async () =>
		codesOf(
			await runCheck({
				config: {
					clientDir: "client",
					clientName: "C",
					contract: api({
						watch: endpoint({
							method: "POST",
							responses: {},
							stream: defineStream({ events: { seen: z.object({}) } }),
						}),
					}),
					contractImport: { module: "../api", name: "api" },
					endpointsDir: "none",
					handlersDir: false,
				},
				exportName: "api",
				root,
			}),
		),
	unsupported_by_php: () =>
		php({
			watch: endpoint({
				responses: {},
				stream: defineStream({ events: { seen: z.object({}) } }),
			}),
		}),
	response_not_plain_json: () => one(answer(z.object({ at: z.date() }))),
	response_shape_changes: () =>
		one(answer(z.object({ a: z.int().default(1) }))),
	secret_in_example: () =>
		one(
			answer(z.object({ password: z.string() }), {
				password: "hunter2-hunter2",
			}),
		),
	singular_collection: () =>
		check(api({ get: endpoint({ path: "/{id}" }) }, {}, "/thing")),
	stale_generated_file: fileCodes,
	unbounded_list: () => one(answer(z.object({ items: z.array(z.int()) }))),
	undeclared_scope: () => one({ scopes: ["b:read"] }),
	unknown_describe_pointer: () =>
		one({
			agent: { describe: "Do {/body/none}", effect: "write", expose: true },
			method: "PUT",
		}),
	unknown_endpoint_file: fileCodes,
	unknown_event_file: async () => {
		const dir = path.join(root, "events");
		await mkdir(path.join(dir, "src/events"), { recursive: true });
		await writeFile(
			path.join(dir, "src/events/gone.event.ts"),
			'defineEvent({ type: "com.example.gone" })',
		);
		return codesOf(await checkContract({ contract: api({}) }, dir));
	},
	unknown_handler_file: fileCodes,
	unmarked_outside_text: () =>
		one({
			agent: { effect: "read", expose: true },
			...answer(z.object({ a: untrustedText() })),
		}),
	unused_allow: async () =>
		codesOf(
			await runCheck({
				config: {
					contract: api({
						get: endpoint({
							allow: [{ code: "missing_concurrency", reason: "Fine." }],
						}),
					}),
					endpointsDir: "none",
					handlersDir: false,
				},
				exportName: "api",
				root,
			}),
		),
	verb_in_path: () => one({ path: "/create" }),
};

test.each(Object.entries(TRIGGERS))("%s is reported", async (code, trigger) => {
	expect(await trigger()).toContain(code);
});

test("every code has a page and a test that triggers it", () => {
	const triggered = new Set([
		...Object.keys(TRIGGERS),
		...CASES.flatMap(({ errors = [], warnings = [] }) => [
			...errors,
			...warnings,
		]),
	]);
	expect(Object.keys(PAGES).toSorted()).toEqual([...triggered].toSorted());
});

test("a finding has the documented shape, with file and line", async () => {
	const dir = path.join(root, "shape");
	await mkdir(path.join(dir, "src/endpoints/things"), { recursive: true });
	await writeFile(
		path.join(dir, "src/endpoints/things/get.endpoint.ts"),
		"export const get = defineEndpoint({\n\trequest: {\n\t\tangle: 1,\n",
	);
	const findings = await checkContract(
		{
			contract: api({
				get: endpoint({ ...body(z.object({ angle: z.int() })) }),
			}),
		},
		dir,
	);
	expect(findings[0]).toEqual({
		code: "missing_field_description",
		severity: "error",
		endpoint: "things.get",
		file: "src/endpoints/things/get.endpoint.ts",
		line: 3,
		message: "The field body.angle has no description.",
		fix: 'Add .describe("...") that says what the field means to the caller.',
		docs: "openapi explain missing_field_description",
	});
});

test("allow silences one code of one endpoint, group or API", async () => {
	const allow = [{ code: "missing_concurrency", reason: "Harmless." }];
	const open = { method: "DELETE" };
	const codes = await check(
		api({
			a: endpoint({ ...open, allow }),
			b: endpoint({ ...open, path: "/{id}" }),
		}),
	);
	expect(codes.filter((code) => code === "missing_concurrency")).toHaveLength(
		1,
	);
});

test("a project without conventions only gets warnings from the new rules", async () => {
	const findings = await checkContract({
		contract: api(
			{
				remove: endpoint({
					agent: { effect: "write", expose: true },
					method: "DELETE",
					scopes: [],
				}),
				start: endpoint({
					...body(z.object({ a_b: z.string().describe("x") })),
					path: "/start",
				}),
			},
			null,
		),
	});
	expect(findings.length).toBeGreaterThan(3);
	expect(findings.filter(({ severity }) => severity === "error")).toEqual([]);
});

test("placeholders in examples are not secrets or personal", async () => {
	const codes = await one(
		answer(z.object({ email: z.string(), password: z.string() }), {
			email: "ada@example.com",
			password: "your-password-here",
		}),
	);
	expect(codes).not.toContain("secret_in_example");
	expect(codes).not.toContain("personal_email_in_example");
});

test("serverRules covers an opaque rule", async () => {
	const codes = await one(
		{
			...body(z.object({ a: z.string().max(5).refine(Boolean) })),
			serverRules: ["/body/a"],
		},
		{ languages: ["php"] },
	);
	expect(codes).not.toContain("opaque_rule");
});

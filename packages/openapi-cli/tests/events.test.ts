import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
	defineApi,
	defineConventions,
	defineEvent,
	defineExample,
	defineWebhook,
} from "@padosoft/openapi";
import { buildApiModel } from "@padosoft/openapi/model";
import { openEnum } from "@padosoft/openapi/validation/zod";
import { z } from "zod";
import { compareModels } from "../src/diff/compare-models";
import { checkContract, listEvents, runCheck, runDiff } from "../src/index";

const good = z.object({
	id: z.string().describe("Id of the note."),
	kind: openEnum(["draft", "final"]).describe("Kind of note."),
});

const saved = defineEvent({
	data: good,
	description: "A note was saved.",
	examples: [
		defineExample(good, { name: "One", value: { id: "a", kind: "draft" } }),
	],
	source: "urn:example:notes",
	type: "com.example.note.saved",
	version: 1,
});

const bad = z.object({
	the_owner: z.string(),
	state: z.enum(["a", "b"]).describe("TODO"),
});

const broken = defineEvent({
	data: bad,
	description: " ",
	examples: [
		defineExample(z.any(), {
			name: "Wrong",
			value: { the_owner: "jo@company.io" },
		}),
	],
	source: "urn:example:notes",
	type: "com.example.note.broken",
	version: 2,
});

const apiOf = (...events: Parameters<typeof defineWebhook>[0]["event"][]) =>
	defineApi({
		conventions: defineConventions({ fieldCase: "camelCase" }),
		description: "x",
		events,
		groups: [],
		title: "x",
		version: "1",
		webhooks: [
			defineWebhook({ description: "Sent when saved.", event: saved }),
		],
	});

test("a complete event has no findings", async () => {
	expect(await checkContract({ contract: apiOf() })).toEqual([]);
});

test("events are checked like fields, examples and texts", async () => {
	const findings = await checkContract({ contract: apiOf(broken) });
	expect(findings.map(({ code }) => code).toSorted()).toEqual([
		"closed_enum_response",
		"field_case",
		"invalid_description",
		"invalid_example",
		"missing_field_description",
		"personal_email_in_example",
		"placeholder_text",
	]);
	expect(
		findings.every(({ message }) =>
			message.startsWith("Event com.example.note.broken.v2: "),
		),
	).toBe(true);
});

test("data that is not plain JSON is reported, not thrown", async () => {
	const dated = defineEvent({
		data: z.object({ at: z.date() }),
		description: "x",
		source: "urn:example:notes",
		type: "com.example.note.dated",
		version: 1,
	});
	const findings = await runCheck({
		config: {
			contract: apiOf(dated),
			endpointsDir: "none",
			handlersDir: false,
		},
		exportName: "api",
		root: import.meta.dir,
	});
	expect(findings.map(({ code }) => code)).toEqual(["response_not_plain_json"]);
});

test("list names every event once", () => {
	const config = { contract: apiOf(saved, broken) };
	expect(
		listEvents(config).map(({ type, webhook }) => [type, webhook]),
	).toEqual([
		["com.example.note.saved.v1", true],
		["com.example.note.broken.v2", false],
	]);
	expect(listEvents(config, "BROKEN")).toHaveLength(1);
});

test("a changed webhook description is compatible", () => {
	const changed = buildApiModel(
		defineApi({
			...apiOf().def,
			webhooks: [
				defineWebhook({ description: "Sent after saving.", event: saved }),
			],
		}),
	);
	expect(
		compareModels(buildApiModel(apiOf()), changed, { now: new Date(0) }),
	).toEqual([
		expect.objectContaining({
			compatibility: "compatible",
			location: "event com.example.note.saved.v1 webhook",
		}),
	]);
});

test("a broken event asks for a new version beside the old one", async () => {
	const root = await mkdtemp(path.join(tmpdir(), "openapi-events-"));
	const moved = defineEvent({ ...saved.def, source: "urn:example:other" });
	await Bun.write(
		path.join(root, "openapi/baseline.json"),
		JSON.stringify(buildApiModel(apiOf())),
	);
	const { findings } = await runDiff({
		config: {
			contract: defineApi({
				description: "x",
				groups: [],
				title: "x",
				version: "1",
				webhooks: [
					defineWebhook({ description: "Sent when saved.", event: moved }),
				],
			}),
		},
		exportName: "api",
		root,
	});
	await rm(root, { force: true, recursive: true });
	expect(findings).toMatchObject([
		{
			code: "event_source_changed",
			fix: expect.stringContaining("new version"),
			severity: "error",
		},
	]);
});

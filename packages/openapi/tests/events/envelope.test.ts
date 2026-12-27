import { describe, expect, test } from "bun:test";
import { z } from "zod";

import {
	type ContractEventData,
	createEvent,
	createEventReader,
	InvalidEventError,
	listContractEvents,
	readBatch,
	readEvent,
	serializeBatch,
	serializeEvent,
	type UnknownFieldsReport,
} from "../../src/events/index";
import { defineApi, defineEvent, defineWebhook } from "../../src/index";

import { eventApi, noteSaved } from "./example";

const minimal = {
	specversion: "1.0",
	id: "1",
	source: "urn:example:a",
	type: "com.example.note.saved.v1",
};
const issuesOf = (work: () => unknown): string[] => {
	try {
		work();
	} catch (error) {
		if (error instanceof InvalidEventError) {
			return error.issues.map(({ path }) => path);
		}
		throw error;
	}
	return [];
};

describe("definitions", () => {
	test("adds the version to the type", () => {
		expect(noteSaved.wireType).toBe("com.example.note.saved.v1");
		expect(listContractEvents(eventApi)).toEqual([noteSaved]);
		const data: ContractEventData<
			typeof eventApi,
			"com.example.note.saved.v1"
		> = {
			id: "a",
			title: "b",
		};
		expect(data.id).toBe("a");
	});

	test.each([
		{ type: "Com.example.saved" },
		{ type: "saved" },
		{ type: "com.example.saved.v1" },
		{ version: 0 },
		{ version: 1.5 },
		{ source: "has space" },
		{ source: "urn:a:{}" },
	])("refuses %j", (change) => {
		expect(() => defineEvent({ ...noteSaved.def, ...change })).toThrow();
	});

	test("two versions live together, two of one version do not", () => {
		const second = defineEvent({ ...noteSaved.def, version: 2 });
		const base = { description: "d", groups: [], title: "t", version: "1" };
		expect(() =>
			defineApi({ ...base, events: [noteSaved, second] }),
		).not.toThrow();
		expect(() =>
			defineApi({
				...base,
				events: [noteSaved, defineEvent({ ...noteSaved.def })],
			}),
		).toThrow("found two");
		expect(() =>
			defineApi({
				...base,
				events: [noteSaved],
				webhooks: [defineWebhook({ description: "d", event: noteSaved })],
			}),
		).not.toThrow();
	});
});

describe("creating", () => {
	test("fills the envelope and copies the cause", async () => {
		const first = await createEvent(noteSaved, {
			data: { id: "a", title: "T" },
			params: { workspace: "my team" },
			time: new Date("2026-12-27T10:00:00Z"),
		});
		expect(first).toEqual({
			specversion: "1.0",
			id: first.id,
			source: "urn:example:notes:my%20team",
			type: "com.example.note.saved.v1",
			time: "2026-12-27T10:00:00Z",
			datacontenttype: "application/json",
			correlationid: first.id,
			hopcount: 0,
			data: { id: "a", title: "T" },
		});
		expect(first.id).toMatch(
			/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
		);
		const second = await createEvent(noteSaved, {
			causedBy: first,
			data: { id: "a", title: "T" },
			params: { workspace: "x" },
		});
		expect(second).toMatchObject({
			causationid: first.id,
			correlationid: first.id,
			hopcount: 1,
		});
		expect(readEvent(serializeEvent(second))).toEqual(second);
		expect(readBatch(serializeBatch([first, second]))).toEqual([first, second]);
	});

	test("refuses data that does not match", async () => {
		await expect(
			createEvent(noteSaved, {
				// @ts-expect-error `title` is missing.
				data: { id: "a" },
				params: { workspace: "x" },
			}),
		).rejects.toThrow(InvalidEventError);
		await expect(
			// @ts-expect-error The source needs `workspace`.
			createEvent(noteSaved, { data: { id: "a", title: "T" } }),
		).rejects.toThrow("workspace");
	});
});

describe("strict reading", () => {
	const read = (change: object) =>
		issuesOf(() => readEvent(JSON.stringify({ ...minimal, ...change })));

	test("takes null as absent and keeps extensions", () => {
		const event = readEvent(
			JSON.stringify({ ...minimal, data: null, subject: null, myext: 3 }),
		);
		expect(event).toEqual({
			...minimal,
			specversion: "1.0",
			extensions: { myext: 3 },
			hopcount: 0,
		});
		expect(serializeEvent(event)).toContain('"myext":3');
	});

	test.each([
		[{ specversion: "0.3" }, "specversion"],
		[{ id: 1 }, "id"],
		[{ id: "" }, "id"],
		[{ id: null }, "id"],
		[{ id: "a\u0000" }, "id"],
		[{ source: "a b" }, "source"],
		[{ data: [] }, "data"],
		[{ data: "x" }, "data"],
		[{ data_base64: "aGk=" }, "data_base64"],
		[{ datacontenttype: "text/plain" }, "datacontenttype"],
		[{ dataschema: "relative" }, "dataschema"],
		[{ hopcount: "1" }, "hopcount"],
		[{ hopcount: -1 }, "hopcount"],
		[{ hopcount: 1.5 }, "hopcount"],
		[{ time: "2026-02-29T00:00:00Z" }, "time"],
		[{ time: "2026-12-27" }, "time"],
		[{ Upper: "x" }, "extensions"],
		[{ extra: {} }, "extensions"],
		[{ extra: 1.5 }, "extensions"],
	])("refuses %j", (change, path) => {
		expect(read(change)).toEqual([path]);
	});

	test("refuses what is not one event or one batch", () => {
		expect(issuesOf(() => readEvent("["))).toEqual(["$"]);
		expect(issuesOf(() => readEvent("[]"))).toEqual(["$"]);
		expect(
			issuesOf(() => readEvent(`\ufeff${JSON.stringify(minimal)}`)),
		).toEqual(["$"]);
		expect(issuesOf(() => readEvent(Uint8Array.of(0xff)))).toEqual(["$"]);
		const deep = `${'{"a":'.repeat(70)}1${"}".repeat(70)}`;
		expect(issuesOf(() => readEvent(deep))).toEqual(["$"]);
		expect(issuesOf(() => readBatch("{}"))).toEqual(["$"]);
		expect(issuesOf(() => readBatch("[1,2]", 1))).toEqual(["$"]);
		expect(issuesOf(() => readBatch(JSON.stringify([minimal, {}])))).toEqual([
			"1.specversion",
		]);
	});
});

describe("unknown fields", () => {
	const nested = defineEvent({
		data: z.strictObject({
			labels: z.record(z.string(), z.object({ name: z.string() })),
			list: z.array(z.object({ a: z.string() })),
			loose: z.looseObject({ a: z.string() }),
		}),
		description: "d",
		source: "urn:example:a",
		type: "com.example.deep.changed",
		version: 1,
	});

	test("are dropped at every depth and reported, never refused", async () => {
		const reports: UnknownFieldsReport[] = [];
		const check = createEventReader({
			events: [nested],
			onUnknownFields: (report) => reports.push(report),
		});
		const event = readEvent(
			JSON.stringify({
				...minimal,
				type: nested.wireType,
				data: JSON.parse(
					'{"__proto__":1,"labels":{"x":{"name":"n","no":1}},"list":[{"a":"b","no":2}],"loose":{"a":"b","kept":3},"new":true}',
				),
			}),
		);
		const result = await check(event);
		expect(result.issues).toBeUndefined();
		expect("event" in result && result.event.data).toEqual({
			labels: { x: { name: "n" } },
			list: [{ a: "b" }],
			loose: { a: "b", kept: 3 },
		});
		expect(reports[0]?.fields).toEqual([
			"data.__proto__",
			"data.labels.x.no",
			"data.list.0.no",
			"data.new",
		]);
	});
});

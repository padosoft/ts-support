import { expect, test } from "bun:test";

import { compareModels } from "../src/index";
import { CASES, toModel } from "./diff-cases";

const NOW = new Date("2026-12-27T00:00:00Z");

const codes = (found: readonly { code: string }[]): string[] =>
	[...new Set(found.map(({ code }) => code))].toSorted();

test("the table has at least 40 pairs", () => {
	expect(CASES.length).toBeGreaterThanOrEqual(40);
});

test.each(CASES.map((item) => [item.name, item] as const))(
	"%s",
	(_name, { after, before, errors = [], warnings = [] }) => {
		const changes = compareModels(toModel(before), toModel(after), {
			now: NOW,
		});
		const of = (compatibility: string) =>
			codes(changes.filter((change) => change.compatibility === compatibility));
		expect(of("breaking")).toEqual([...errors].toSorted());
		expect(of("warning")).toEqual([...warnings].toSorted());
	},
);

test("a model compared with itself has no changes", () => {
	const model = toModel({ body: { properties: {}, type: "object" } });
	expect(compareModels(model, model, { now: NOW })).toEqual([]);
});

import { afterEach, describe, expect, it, mock, spyOn } from "bun:test";
import { z } from "zod";
import * as mini from "zod/mini";
import {
	check,
	parseFields,
	parseList,
	type Reader,
	readVar,
} from "../src/config";
import * as root from "../src/index";

const PRIVATE = "someone@example.test";

const recorder = () => {
	const calls: unknown[][] = [];
	return { calls, warn: (...args: unknown[]): void => void calls.push(args) };
};

afterEach(() => {
	mock.restore();
});

describe.each([
	["zod", z.string(), z.number()],
	["zod/mini", mini.string(), mini.number()],
])("check with a %s schema", (_name, text, count) => {
	it("returns the parsed value and notes nothing", () => {
		const problems: string[] = [];
		expect(check(text, "ok", "NAME", problems)).toBe("ok");
		expect(problems).toEqual([]);
	});

	it("notes where and why, never the value", () => {
		const problems: string[] = [];
		expect(check(count, PRIVATE, "NAME", problems)).toBeUndefined();
		expect(problems).toHaveLength(1);
		expect(problems[0]).toStartWith("NAME: ");
		expect(problems[0]?.length).toBeGreaterThan("NAME: ".length);
		expect(problems.join()).not.toContain(PRIVATE);
	});
});

describe("check", () => {
	it("notes every issue with its path", () => {
		const problems: string[] = [];
		const schema = mini.object({
			a: mini.number(),
			b: mini.array(mini.string()),
		});
		check(schema, { a: "x", b: ["ok", 1] }, "NAME", problems);
		expect(problems.map((problem) => problem.split(":")[0])).toEqual([
			"NAME.a",
			"NAME.b.1",
		]);
	});
});

describe("parseList", () => {
	const item = mini.object({ id: mini.string() });

	it("drops invalid entries one by one", () => {
		const problems: string[] = [];
		const raw = [{ id: "a" }, { id: PRIVATE.length }, "nonsense", { id: "b" }];
		expect(parseList(item, raw, "LIST", problems)).toEqual([
			{ id: "a" },
			{ id: "b" },
		]);
		expect(problems.map((problem) => problem.split(":")[0])).toEqual([
			"LIST.1.id",
			"LIST.2",
		]);
	});

	it("drops entries that the schema reads as empty, without a note", () => {
		const blankAsAbsent = mini.pipe(
			mini.string(),
			mini.transform((value) => value || undefined),
		);
		const problems: string[] = [];
		expect(parseList(blankAsAbsent, ["a", "", "b"], "LIST", problems)).toEqual([
			"a",
			"b",
		]);
		expect(problems).toEqual([]);
	});

	it.each([PRIVATE, { 0: "a" }, null, 5])(
		"is undefined when %p is not a list",
		(raw) => {
			const problems: string[] = [];
			expect(parseList(item, raw, "LIST", problems)).toBeUndefined();
			expect(problems).toHaveLength(1);
			expect(problems[0]).toStartWith("LIST: ");
			expect(problems.join()).not.toContain(PRIVATE);
		},
	);
});

describe("parseFields", () => {
	const fields = { name: mini.string(), days: z.number() };

	it("drops invalid and unknown fields one by one", () => {
		const problems: string[] = [];
		const parsed = parseFields(
			fields,
			{ name: "shop", days: PRIVATE, extra: PRIVATE },
			"VAR",
			problems,
		);
		expect(parsed).toStrictEqual({ name: "shop" });
		expect(problems).toHaveLength(2);
		expect(problems[0]).toStartWith("VAR.days: ");
		expect(problems[1]).toBe("VAR.extra: unknown key");
		expect(problems.join()).not.toContain(PRIVATE);
	});

	it("leaves out absent fields, so that defaults survive a spread", () => {
		const optional = { name: mini.optional(mini.string()) };
		const parsed = parseFields(optional, { name: undefined }, "VAR", []);
		expect({ name: "default", ...parsed }).toEqual({ name: "default" });
	});

	it("treats inherited names as unknown keys", () => {
		const problems: string[] = [];
		const raw: unknown = JSON.parse(
			'{"constructor":1,"toString":2,"__proto__":{"days":3}}',
		);
		expect(parseFields(fields, raw, "VAR", problems)).toStrictEqual({});
		expect(problems).toContain("VAR.constructor: unknown key");
		expect(problems).toContain("VAR.toString: unknown key");
	});

	it.each([PRIVATE, ["a"], null, 5])(
		"is undefined when %p is not an object",
		(raw) => {
			const problems: string[] = [];
			expect(parseFields(fields, raw, "VAR", problems)).toBeUndefined();
			expect(problems).toHaveLength(1);
			expect(problems[0]).toStartWith("VAR: ");
			expect(problems.join()).not.toContain(PRIVATE);
		},
	);
});

describe("readVar", () => {
	const read: Reader<string[]> = (raw, problems) =>
		parseList(mini.string(), raw, "VAR", problems);

	it("is silently undefined for an absent var, without reading it", () => {
		const logger = recorder();
		const spy = mock(read);
		expect(readVar(spy, undefined, logger)).toBeUndefined();
		expect(spy).not.toHaveBeenCalled();
		expect(logger.calls).toEqual([]);
	});

	it("says nothing about a valid var", () => {
		const logger = recorder();
		expect(readVar(read, ["a"], logger)).toEqual(["a"]);
		expect(logger.calls).toEqual([]);
	});

	it("warns once with all the problems", () => {
		const logger = recorder();
		expect(readVar(read, ["a", 1, 2], logger)).toEqual(["a"]);
		expect(logger.calls).toHaveLength(1);
		const [message, ...problems] = logger.calls[0] ?? [];
		expect(message).toBe("Invalid configuration");
		expect(problems).toHaveLength(2);
	});

	it("reads a null var and reports it", () => {
		const logger = recorder();
		expect(readVar(read, null, logger)).toBeUndefined();
		expect(logger.calls).toHaveLength(1);
	});

	it("logs somewhere without being given a logger", () => {
		const warn = spyOn(console, "warn").mockImplementation(() => {});
		readVar(read, 5);
		expect(warn).toHaveBeenCalledTimes(1);
	});
});

describe("the root entry", () => {
	it("leaves the parser out, so that the other modules work without zod", () => {
		expect(Object.keys(root)).not.toContain("readVar");
		expect(Object.keys(root)).toContain("withSwr");
	});
});

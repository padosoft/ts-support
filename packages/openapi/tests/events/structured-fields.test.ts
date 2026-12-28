import { describe, expect, test } from "bun:test";

import {
	Decimal,
	DisplayString,
	MalformedFieldError,
	parseDictionary,
	parseItem,
	parseList,
	SfDate,
	serializeDictionary,
	serializeItem,
	serializeList,
	Token,
} from "../../src/events/structured-fields";

const item = (field: string) => parseItem(field).value;

describe("structured fields", () => {
	test("reads each kind of value", () => {
		expect(item("42")).toBe(42);
		expect(item("-999999999999999")).toBe(-999_999_999_999_999);
		expect(item("4.5")).toEqual(new Decimal(4.5));
		expect(item('"a \\"b\\" \\\\"')).toBe('a "b" \\');
		expect(item("foo/bar:baz")).toEqual(new Token("foo/bar:baz"));
		expect(item(":aGk=:")).toEqual(new TextEncoder().encode("hi"));
		expect(item("?0")).toBe(false);
		expect(item("@1659578233")).toEqual(new SfDate(1_659_578_233));
		expect(item('%"f%c3%bc"')).toEqual(new DisplayString("fü"));
		expect(item("  1  ")).toBe(1);
	});

	test.each([
		"",
		"1000000000000000",
		"1.",
		"1.2345",
		"1234567890123.1",
		"-",
		'"a',
		'"\\n"',
		'"é"',
		":a$:",
		":a:",
		"?2",
		"@1.5",
		'%"%C3%BC"',
		'%"%c3"',
		"1;A=1",
		"1 2",
		"\t1",
	])("refuses the item %j", (field) => {
		expect(() => parseItem(field)).toThrow(MalformedFieldError);
	});

	test.each(["a=1,", "a=1 b=2", "A=1", "a=(1", "a=(1,2)", 'a=(1"x")'])(
		"refuses the dictionary %j",
		(field) => {
			expect(() => parseDictionary(field)).toThrow(MalformedFieldError);
		},
	);

	test("writes back what it reads", () => {
		const dictionary =
			'a=1, b;x=?0, c=("d" e;f=1.5);g=:aGk=:, h=%"%c3%bc%22", i=@0';
		expect(serializeDictionary(parseDictionary(dictionary))).toBe(dictionary);
		expect(serializeList(parseList('1,\t"a" , ()'))).toBe('1, "a", ()');
		expect(serializeDictionary(parseDictionary(""))).toBe("");
	});

	test("the last of a repeated key wins, in the first place", () => {
		expect(serializeDictionary(parseDictionary("a=1, b=2, a=3"))).toBe(
			"a=3, b=2",
		);
	});

	test("rounds decimals to even and refuses what cannot be written", () => {
		const write = (value: Decimal) =>
			serializeItem({ parameters: new Map(), value });
		expect(write(new Decimal(0.0625))).toBe("0.062");
		expect(write(new Decimal(2))).toBe("2.0");
		expect(() => write(new Decimal(1e12))).toThrow(MalformedFieldError);
		expect(() => serializeItem({ parameters: new Map(), value: "é" })).toThrow(
			MalformedFieldError,
		);
		expect(() => serializeItem({ parameters: new Map(), value: 1.5 })).toThrow(
			MalformedFieldError,
		);
	});
});

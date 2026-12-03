import { describe, expect, it } from "bun:test";
import { checkQuery, type QueryRules, sanitizeQuery } from "../src/query";

const rules = {
	page: { type: "integer", min: 1, max: 100 },
	offset: { type: "integer", max: 0 },
	price: { type: "decimal", max: 99.5 },
	term: { type: "string", min: 3, max: 5 },
	preview: { type: "boolean" },
	points: { type: "array" },
	ids: { type: "integer", forms: ["list"] },
	facet: { type: "integer", min: 1, forms: ["map", "dot"] },
	tag: { type: "string", forms: ["plain", "list"] },
} satisfies QueryRules;

const pairs = (...entries: [string, string][]): URLSearchParams =>
	new URLSearchParams(entries);

const rejected = (query: string | URLSearchParams): string[] =>
	checkQuery(new URLSearchParams(query), rules).map((problem) => problem.key);

describe("checkQuery numbers", () => {
	it("accepts digits within the bounds", () => {
		expect(rejected("page=1&page=100&price=0&price=99.5&offset=0")).toEqual([]);
	});

	it("rejects anything between or around the digits", () => {
		for (const value of [
			"1x5",
			"1'5",
			"1;5",
			"1 5",
			"1e1",
			"+5",
			"-5",
			"5.",
			".5",
			" 5",
			"5\n",
		]) {
			expect(rejected(pairs(["page", value]))).toEqual(["page"]);
			expect(rejected(pairs(["price", value]))).toEqual(["price"]);
		}
	});

	it("rejects a fraction for an integer and an unsafe integer", () => {
		expect(rejected("page=1.5")).toEqual(["page"]);
		expect(
			checkQuery(pairs(["n", "9007199254740993"]), { n: { type: "integer" } }),
		).toHaveLength(1);
		expect(
			checkQuery(pairs(["n", "9".repeat(400)]), { n: { type: "decimal" } }),
		).toHaveLength(1);
	});

	it("has no implicit minimum and honours a maximum of zero", () => {
		expect(
			checkQuery(pairs(["n", "0"]), { n: { type: "integer", max: 1 } }),
		).toEqual([]);
		expect(rejected("offset=1")).toEqual(["offset"]);
		expect(rejected("page=0")).toEqual(["page"]);
		expect(rejected("page=101")).toEqual(["page"]);
		expect(rejected("price=99.6")).toEqual(["price"]);
	});
});

describe("checkQuery decimal comma", () => {
	const amounts = {
		amount: { type: "decimal", max: 99.5, comma: true },
	} satisfies QueryRules;
	const problems = (value: string) =>
		checkQuery(new URLSearchParams([["amount", value]]), amounts);

	it("takes a comma as the separator where the rule says so", () => {
		for (const value of ["12,50", "12.50", "12", "99,5"]) {
			expect(problems(value)).toEqual([]);
		}
	});

	it("applies the bounds to the whole number", () => {
		expect(problems("99,6")).toEqual([{ key: "amount", reason: "above 99.5" }]);
	});

	it("takes one separator, between digits", () => {
		for (const value of ["1,2,3", "1.2,3", "1,2.3", "1,", ",5", "1;5", "1x5"]) {
			expect(problems(value)).toEqual([
				{ key: "amount", reason: "not a number" },
			]);
		}
	});

	it("does not take a comma unless asked", () => {
		expect(rejected("price=12,50")).toEqual(["price"]);
	});
});

describe("checkQuery other types", () => {
	it("bounds the length of a string from both sides", () => {
		expect(rejected("term=abc&term=abcde")).toEqual([]);
		expect(rejected("term=ab")).toEqual(["term"]);
		expect(rejected("term=abcdef")).toEqual(["term"]);
	});

	it("accepts only the four boolean spellings", () => {
		expect(rejected("preview=true&preview=false&preview=1&preview=0")).toEqual(
			[],
		);
		expect(rejected("preview=yes")).toEqual(["preview"]);
	});

	it("wants brackets around an array value", () => {
		expect(rejected("points=[1,2]")).toEqual([]);
		expect(rejected("points=1,2")).toEqual(["points"]);
		expect(rejected("points=[1,2")).toEqual(["points"]);
	});
});

describe("checkQuery key forms", () => {
	it("checks every list entry", () => {
		expect(rejected("ids[]=1&ids[0]=2&ids[12]=3")).toEqual([]);
		expect(rejected("ids[]=a")).toEqual(["ids[]"]);
		expect(rejected("ids[x]=1")).toEqual(["ids[x]"]);
		expect(rejected("ids[][]=1")).toEqual(["ids[][]"]);
	});

	it("checks the key and the value of a map entry", () => {
		expect(
			rejected("facet[7]=1&facet[7][]=2&facet[7][0]=3&facet%5B7%5D%5B%5D=4"),
		).toEqual([]);
		for (const key of [
			"facet[abc][]",
			"facet[0][]",
			"facet[][]",
			"facet[7][][]",
			"facet[7]x",
			"facet[7][x]",
			"facet[7",
		]) {
			expect(rejected(pairs([key, "1"]))).toEqual([key]);
		}
		expect(rejected(pairs(["facet[7][]", "abc"]))).toEqual(["facet[7][]"]);
	});

	it("wants exactly name.key.value in the dot form, the value repeated", () => {
		expect(rejected("facet.7.9=9")).toEqual([]);
		for (const query of [
			"facet.7.9=8",
			"facet.7=7",
			"facet.abc.9=9",
			"facet.7.9.junk=9",
			"facet..9=9",
		]) {
			expect(rejected(query)).toHaveLength(1);
		}
	});

	it("rejects a form the rule does not allow, plain included", () => {
		expect(rejected("facet=9")).toEqual(["facet"]);
		expect(rejected("ids=9")).toEqual(["ids"]);
		expect(rejected("page[]=1")).toEqual(["page[]"]);
		expect(rejected("page.x=1")).toEqual(["page.x"]);
		expect(rejected("tag=a&tag[]=b")).toEqual([]);
	});
});

describe("checkQuery key precedence", () => {
	it("reads digits in brackets as a list entry, whatever the order of the forms", () => {
		for (const forms of [
			["list", "map"],
			["map", "list"],
		] as const) {
			const both = {
				tag: { type: "string", min: 3, forms },
			} satisfies QueryRules;
			expect(
				checkQuery(
					new URLSearchParams("tag[0]=abcd&tag[]=abcd&tag[key]=abcd"),
					both,
				),
			).toEqual([]);
			expect(
				checkQuery(new URLSearchParams("tag[ab]=abcd"), both),
			).toHaveLength(1);
		}
	});
});

describe("checkQuery scope", () => {
	it("ignores undeclared names, in any shape", () => {
		expect(rejected("other=x&other[y]=z&other.a.b=c&pages=x")).toEqual([]);
	});

	it("never treats an inherited property as a rule", () => {
		const query =
			"constructor=1&__proto__=1&toString[a]=1&hasOwnProperty.a.b=1";
		expect(rejected(query)).toEqual([]);
		expect(sanitizeQuery(new URLSearchParams(query), rules).toString()).toBe(
			"",
		);
	});

	it("does not check an empty value", () => {
		expect(
			rejected("page=&facet[7][]=&facet.7.9=&ids[]=&term=&points="),
		).toEqual([]);
	});

	it("still checks the key of an empty value", () => {
		for (const key of [
			"facet[abc][]",
			"facet[][]",
			"facet",
			"page[]",
			"page.x",
			"facet.abc.9",
			"facet.7.abc",
			"facet.7",
		]) {
			expect(rejected(pairs([key, ""]))).toEqual([key]);
		}
	});

	it("returns every problem without any value in it", () => {
		const problems = checkQuery(
			new URLSearchParams("page=secret-one&term=secret-two-long"),
			rules,
		);
		expect(problems.map((problem) => problem.key)).toEqual(["page", "term"]);
		expect(JSON.stringify(problems)).not.toContain("secret");
	});

	it("says why", () => {
		expect(
			checkQuery(new URLSearchParams("page=101&page=x&facet=1"), rules),
		).toEqual([
			{ key: "page", reason: "above 100" },
			{ key: "page", reason: "not an integer" },
			{ key: "facet", reason: "form not allowed" },
		]);
	});
});

describe("sanitizeQuery", () => {
	const clean = (query: string, keep?: string[]): [string, string][] => [
		...sanitizeQuery(new URLSearchParams(query), rules, { keep }),
	];

	it("removes undeclared parameters, bracketed or dotted ones included", () => {
		expect(
			clean("other=1&evil[x]=1&evil[]=1&evil.a.b=b&pages=2&page=2"),
		).toEqual([["page", "2"]]);
	});

	it("keeps declared names only in their allowed forms", () => {
		expect(
			clean(
				"page[]=1&ids=1&ids[]=2&facet[7][]=3&facet.7.9=9&facet.7=7&facet[7][][]=1",
			),
		).toEqual([
			["ids[]", "2"],
			["facet[7][]", "3"],
			["facet.7.9", "9"],
		]);
	});

	it("keeps order and repeats, and does not judge values", () => {
		expect(clean("term=x&page=abc&term=y&page=")).toEqual([
			["term", "x"],
			["page", "abc"],
			["term", "y"],
			["page", ""],
		]);
	});

	it("keeps the extra names exactly, not their other forms", () => {
		expect(clean("country=it&country[]=x&other=1", ["country"])).toEqual([
			["country", "it"],
		]);
	});

	it("leaves the given query untouched", () => {
		const query = new URLSearchParams("other=1&page=2");
		sanitizeQuery(query, rules);
		expect(query.toString()).toBe("other=1&page=2");
	});
});

describe("QueryRules", () => {
	it("refuses, at compile time, options a type does not have", () => {
		const wrong: QueryRules[] = [
			// @ts-expect-error an integer has no separator
			{ a: { type: "integer", comma: true } },
			// @ts-expect-error a boolean has no maximum
			{ a: { type: "boolean", max: 1 } },
			// @ts-expect-error unknown type
			{ a: { type: "number" } },
			// @ts-expect-error unknown form
			{ a: { type: "string", forms: ["tree"] } },
		];
		expect(wrong).toHaveLength(4);
	});
});

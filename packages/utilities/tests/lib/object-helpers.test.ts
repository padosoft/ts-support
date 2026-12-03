import { describe, expect, it } from "bun:test";
import {
	average,
	getRandomEl,
	isObject,
	removeKeys,
	standardDeviation,
} from "../../src/lib/utils";

describe("isObject", () => {
	it("is true for objects only, not for arrays or null", () => {
		expect(isObject({})).toBe(true);
		expect(isObject(new Date(0))).toBe(true);
		expect(isObject([])).toBe(false);
		expect(isObject(null)).toBe(false);
		expect(isObject("a")).toBe(false);
	});
});

describe("removeKeys", () => {
	it("removes keys at every depth", () => {
		const result = removeKeys(
			{ secret: 1, keep: { secret: 2, deep: { secret: 3, ok: true } } },
			["secret"],
		);
		expect(result).toEqual({ keep: { deep: { ok: true } } });
	});

	it("keeps arrays as arrays and cleans what they hold", () => {
		const result = removeKeys({ list: [{ secret: 1, b: 2 }, 3] }, ["secret"]);
		expect(Array.isArray(result.list)).toBe(true);
		expect(result).toEqual({ list: [{ b: 2 }, 3] });
	});

	it("leaves other instances as they are", () => {
		const at = new Date(0);
		const seen = new Map([["secret", 1]]);
		const result = removeKeys({ at, seen, nothing: null }, ["secret"]);
		expect(result.at).toBe(at);
		expect(result.seen).toBe(seen);
		expect(result.nothing).toBeNull();
	});

	it("does not change its input", () => {
		const input = { a: { secret: 1 } };
		removeKeys(input, ["secret"]);
		expect(input).toEqual({ a: { secret: 1 } });
	});

	it("does not let a __proto__ key from parsed JSON replace the prototype", () => {
		const input = JSON.parse('{"__proto__":{"polluted":true},"a":1}');
		const result: object = removeKeys(input, ["secret"]);
		expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
		expect(Object.keys(result)).toContain("__proto__");
	});
});

describe("getRandomEl", () => {
	it("returns an element of the array", () => {
		const values = [1, 2, 3];
		for (let i = 0; i < 20; i++) {
			expect(values).toContain(getRandomEl(values) as number);
		}
	});

	it("returns undefined for an empty array", () => {
		expect(getRandomEl([])).toBeUndefined();
	});
});

describe("average and standardDeviation", () => {
	it("computes the mean and the population standard deviation", () => {
		const values = [2, 4, 4, 4, 5, 5, 7, 9];
		expect(average(values)).toBe(5);
		expect(standardDeviation(values)).toBe(2);
		expect(standardDeviation(values, 5)).toBe(2);
	});

	it("is NaN without values", () => {
		expect(average([])).toBeNaN();
		expect(standardDeviation([])).toBeNaN();
	});
});

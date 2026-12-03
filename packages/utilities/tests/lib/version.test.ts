import { describe, expect, test } from "bun:test";
import { compareVersions, parseVersion } from "../../src/lib/version";

describe("parseVersion", () => {
	test("reads the leading numbers and cuts what follows", () => {
		expect(parseVersion("3.2.1")).toEqual([3, 2, 1]);
		expect(parseVersion(" v3.2 ")).toEqual([3, 2]);
		expect(parseVersion("3.2.1-rc.4")).toEqual([3, 2, 1]);
		expect(parseVersion("1.0.0 (42)")).toEqual([1, 0, 0]);
	});

	test("gives nothing for a value that does not start with a number", () => {
		expect(parseVersion("latest")).toBeUndefined();
		expect(parseVersion("")).toBeUndefined();
	});
});

describe("compareVersions", () => {
	test("compares segment by segment, as numbers", () => {
		expect(compareVersions("1.9.0", "1.10.0")).toBe(-1);
		expect(compareVersions("10.0.0", "2.0.0")).toBe(1);
		expect(compareVersions("3.1.0", "3.1.0")).toBe(0);
	});

	test("counts a missing segment as zero", () => {
		expect(compareVersions("2", "2.0.0")).toBe(0);
		expect(compareVersions("2.0", "2.0.1")).toBe(-1);
	});

	test("gives nothing when either side is unreadable", () => {
		expect(compareVersions("latest", "1.0.0")).toBeUndefined();
		expect(compareVersions("1.0.0", "latest")).toBeUndefined();
	});
});

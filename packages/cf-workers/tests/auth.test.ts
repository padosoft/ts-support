import { describe, expect, it } from "bun:test";
import { isValidToken } from "../src/auth";

describe("isValidToken", () => {
	it("accepts the expected token", () => {
		expect(isValidToken("s3cret", "s3cret")).toBe(true);
	});

	it("rejects everything while the secret is unset or empty", () => {
		for (const expected of [undefined, null, ""]) {
			expect(isValidToken("anything", expected)).toBe(false);
			expect(isValidToken("", expected)).toBe(false);
			expect(isValidToken(undefined, expected)).toBe(false);
		}
	});

	it("rejects a missing or wrong token", () => {
		expect(isValidToken(undefined, "s3cret")).toBe(false);
		expect(isValidToken(null, "s3cret")).toBe(false);
		expect(isValidToken("", "s3cret")).toBe(false);
		expect(isValidToken("s3cre", "s3cret")).toBe(false);
		expect(isValidToken("S3cret", "s3cret")).toBe(false);
	});

	it("rejects a configured secret shorter than minLength", () => {
		expect(isValidToken("short", "short", { minLength: 6 })).toBe(false);
		expect(isValidToken("longer", "longer", { minLength: 6 })).toBe(true);
	});

	it("rejects tokens over the length cap", () => {
		const long = "a".repeat(300);
		expect(isValidToken(long, long)).toBe(false);
		expect(isValidToken(long, long, { maxLength: 400 })).toBe(true);
	});
});

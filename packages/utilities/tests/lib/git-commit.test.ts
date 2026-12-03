import { describe, expect, test } from "bun:test";
import { parseGitCommit } from "../../src/lib/git-commit";

const SHA = "0123456789abcdef0123456789abcdef01234567";

describe("parseGitCommit", () => {
	test("keeps a short or full lowercase SHA, also marked dirty", () => {
		for (const value of [SHA, "a1b2c3d", `${SHA}-dirty`]) {
			expect(parseGitCommit(value)).toBe(value);
		}
	});

	test("gives nothing for anything else", () => {
		for (const value of ["a1b2c3", SHA.toUpperCase(), "main", 1234567, null]) {
			expect(parseGitCommit(value)).toBeUndefined();
		}
	});
});

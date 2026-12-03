import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveGitCommit } from "../../src/lib/build-commit";

const SHA = "0123456789abcdef0123456789abcdef01234567";
const OTHER = "fedcba9876543210fedcba9876543210fedcba98";

const never = (): string => {
	throw new Error("git must not run");
};

/** Answers `rev-parse` and `status`, throwing when given an `Error`. */
const fakeGit =
	(responses: { head: string | Error; status?: string | Error }) =>
	(args: readonly string[]): string => {
		// Untracked files (local builds, `.env`) do not make a bundle dirty.
		if (args[0] === "status") expect(args).toContain("--untracked-files=no");
		const response =
			args[0] === "rev-parse" ? responses.head : responses.status;
		if (response instanceof Error) throw response;
		if (response === undefined) throw new Error(`unexpected git ${args[0]}`);
		return response;
	};

describe("resolveGitCommit", () => {
	test("the build service variable wins", () => {
		expect(
			resolveGitCommit({
				cwd: ".",
				env: { EAS_BUILD_GIT_COMMIT_HASH: SHA, GITHUB_SHA: OTHER },
				runGit: never,
			}),
		).toBe(SHA);
	});

	test("falls back to the CI variable, normalised, skipping a value that is no SHA", () => {
		expect(
			resolveGitCommit({
				cwd: ".",
				env: {
					EAS_BUILD_GIT_COMMIT_HASH: "not-a-sha",
					GITHUB_SHA: `  ${OTHER.toUpperCase()}\n`,
				},
				runGit: never,
			}),
		).toBe(OTHER);
	});

	test("reads HEAD locally", () => {
		expect(
			resolveGitCommit({
				cwd: ".",
				env: {},
				runGit: fakeGit({ head: SHA, status: "" }),
			}),
		).toBe(SHA);
	});

	test("marks uncommitted changes", () => {
		expect(
			resolveGitCommit({
				cwd: ".",
				env: {},
				runGit: fakeGit({ head: SHA, status: " M src/a.ts" }),
			}),
		).toBe(`${SHA}-dirty`);
	});

	test("keeps the commit when only the status fails", () => {
		expect(
			resolveGitCommit({
				cwd: ".",
				env: {},
				runGit: fakeGit({ head: SHA, status: new Error("index.lock") }),
			}),
		).toBe(SHA);
	});

	test("gives nothing without a repository or with unreadable output", () => {
		expect(
			resolveGitCommit({
				cwd: ".",
				env: {},
				runGit: fakeGit({ head: new Error("not a git repository") }),
			}),
		).toBeUndefined();
		expect(
			resolveGitCommit({
				cwd: ".",
				env: {},
				runGit: fakeGit({ head: "garbage" }),
			}),
		).toBeUndefined();
	});

	test("reads process.env by default", () => {
		const before = process.env["EAS_BUILD_GIT_COMMIT_HASH"];
		process.env["EAS_BUILD_GIT_COMMIT_HASH"] = SHA;
		try {
			expect(resolveGitCommit({ cwd: ".", runGit: never })).toBe(SHA);
		} finally {
			if (before === undefined) {
				delete process.env["EAS_BUILD_GIT_COMMIT_HASH"];
			} else {
				process.env["EAS_BUILD_GIT_COMMIT_HASH"] = before;
			}
		}
	});

	test("never throws with the real git outside a repository", () => {
		const folder = mkdtempSync(join(tmpdir(), "no-repo-"));
		try {
			expect(resolveGitCommit({ cwd: folder, env: {} })).toBeUndefined();
		} finally {
			rmSync(folder, { recursive: true, force: true });
		}
	});
});

import { expect, test } from "bun:test";
import path from "node:path";

// `example.test.ts` keeps the README equal to `client-example.ts`, and
// `openapi-cli/tests/handwritten.test.ts` keeps the client it uses equal to what
// is generated. This checks the types of the two together.
test("the client snippets of the README type-check", () => {
	const { exitCode, stdout } = Bun.spawnSync([
		process.execPath,
		"x",
		"tsc",
		"-p",
		path.join(import.meta.dir, "tsconfig.readme.json"),
	]);
	expect(stdout.toString()).toBe("");
	expect(exitCode).toBe(0);
}, 120_000);

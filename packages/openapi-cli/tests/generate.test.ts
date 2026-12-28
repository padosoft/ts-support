import { expect, test } from "bun:test";
import path from "node:path";

import { defineConfig, generateFiles } from "../src/index";
import { library } from "./sample-api";

/**
 * The expected files end in `.txt`, so the linter leaves generated code as it is.
 * Run with `UPDATE_EXPECTED=1` after a wanted change, then read the difference.
 */
const expectedDir = path.join(import.meta.dir, "expected");

const config = defineConfig({
	clientDir: "client",
	clientName: "LibraryClient",
	contract: library,
	contractImport: { module: "./sample-api", name: "library" },
	endpointsDir: "endpoints",
	handlersDir: "handlers",
	implementerImport: { module: "#implementer", name: "api" },
	serverUrl: "/api/v1",
});

const FILES = [
	"AGENTS.md",
	"src/generated/api-client.ts",
	"src/generated/books-api.ts",
	"src/generated/books-queries.ts",
	"src/generated/openapi.json",
];

test("generates the committed client for the sample API", async () => {
	const files = generateFiles(config);
	expect([...files.keys()].toSorted()).toEqual(FILES);
	for (const [file, content] of files) {
		const expected = Bun.file(
			path.join(expectedDir, `${path.basename(file)}.txt`),
		);
		if (process.env["UPDATE_EXPECTED"]) {
			await Bun.write(expected, content);
		}
		expect(content).toBe((await expected.text()).replaceAll("\r\n", "\n"));
	}
});

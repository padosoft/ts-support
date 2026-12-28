import { expect, test } from "bun:test";
import path from "node:path";

import { featureApi } from "../../openapi/tests/feature-fixture";
import { defineConfig, generateFiles } from "../src/index";

/**
 * The client of the runtime tests is written by hand. This keeps it equal to
 * what is generated, so those tests stay a proof about generated clients.
 */
const handwritten = await Bun.file(
	path.join(import.meta.dir, "../../openapi/tests/client/generated.ts"),
).text();

const generated = [
	...generateFiles(
		defineConfig({
			clientDir: "client",
			clientName: "NotesClient",
			contract: featureApi,
			contractImport: { module: "../feature-fixture", name: "featureApi" },
		}),
	),
]
	.filter(([file]) => file.endsWith(".ts"))
	.map(([, content]) => content)
	.join("\n");

/**
 * The top-level constants and classes by name, without comments, without what a
 * formatter decides (space, trailing commas, quotes around keys) and without
 * the local name for the type of the API, which depends on the split in files.
 */
const declarations = (source: string): Map<string, string> =>
	new Map(
		[
			...source.replaceAll(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gmu, "").matchAll(
				// One line, or up to the closing brace at the start of a line.
				/^(?:export )?(?:const|class) (?<name>\w+)(?:.*\};$|[\s\S]*?^\}(?: as const)?;?$)/gmu,
			),
		].map(({ 0: text, groups }) => [
			groups?.["name"] ?? "",
			text
				.replaceAll(/\bApi\b/gu, "typeof featureApi")
				.replaceAll(/"(\w+)":/gu, "$1:")
				.replaceAll(/\s+/gu, "")
				.replaceAll(/,(?=[\])}>])/gu, ""),
		]),
	);

const expected = declarations(handwritten);
const actual = declarations(generated);

test("every declaration of the handwritten client is compared", () => {
	expect([...expected.keys()].sort()).toEqual([
		"NotesApi",
		"NotesClient",
		"approval",
		"listPages",
		"notesPageQueries",
	]);
});

// Calls, descriptors, argument and option types, and the constants they use.
test.each([...expected.keys()])("%s is what is generated", (name) => {
	expect(actual.get(name)).toBe(expected.get(name) ?? "");
});

/**
 * Compares the built public API with `surface.snapshot.json`. Additions pass;
 * removals and changes fail. To record intended additions (or an accepted
 * change), build and run with `UPDATE_SURFACE=1`.
 */
import { beforeAll, describe, expect, it } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readSurface, type Surface } from "./surface";

const snapshotFile = join(
	dirname(fileURLToPath(import.meta.url)),
	"surface.snapshot.json",
);

function missing(
	expected: Record<string, string[]>,
	actual: Record<string, string[]>,
): string[] {
	return Object.entries(expected).flatMap(([subpath, names]) => {
		const found = actual[subpath];
		if (!found) return [`${subpath} (subpath)`];
		return names
			.filter((name) => !found.includes(name))
			.map((name) => `${subpath}: ${name}`);
	});
}

describe("public API surface", () => {
	let actual: Surface;
	let expected: Surface;

	beforeAll(async () => {
		actual = await readSurface();
		if (process.env["UPDATE_SURFACE"] === "1") {
			writeFileSync(snapshotFile, `${JSON.stringify(actual, null, "\t")}\n`);
		}
		expected = JSON.parse(readFileSync(snapshotFile, "utf-8")) as Surface;
	});

	it("keeps every export of every subpath", () => {
		expect(missing(expected.exports, actual.exports)).toEqual([]);
	});

	it("keeps every runtime export of every subpath", () => {
		expect(missing(expected.values, actual.values)).toEqual([]);
	});

	it("keeps every public and protected member of OpenApiClient", () => {
		const changed = expected.members.filter(
			(member) => !actual.members.includes(member),
		);

		expect(changed).toEqual([]);
	});
});

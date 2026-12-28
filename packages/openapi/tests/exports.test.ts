import { expect, test } from "bun:test";

test("every entry of the build can be imported by its subpath", async () => {
	const read = async (name: string): Promise<string> =>
		await Bun.file(new URL(`../${name}`, import.meta.url)).text();
	const entries = [
		...(await read("tsdown.config.ts")).matchAll(/"src\/(.+)\.ts"/gu),
	].map(([, path = ""]) => path);
	// SAFETY: the manifest of this package, which declares its exports.
	const { exports } = JSON.parse(await read("package.json")) as {
		readonly exports: Record<string, unknown>;
	};

	expect(entries.length).toBeGreaterThan(10);

	for (const path of entries) {
		const subpath = path.replace(/(^|\/)index$/u, "");
		expect(exports[subpath ? `./${subpath}` : "."]).toEqual({
			default: `./dist/${path}.mjs`,
			types: `./dist/${path}.d.mts`,
		});
	}
});

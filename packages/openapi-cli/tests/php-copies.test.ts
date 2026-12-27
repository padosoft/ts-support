import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import path from "node:path";

/** The sibling repository that runs the generated PHP, when it is checked out beside this one. */
const sibling = path.resolve(import.meta.dir, "../../../../laravel-openapi");

/** Each copy of a golden folder there. Scaffolds are written by hand in the copy. */
const COPIES = [
	["expected-laravel", "tests/Fixtures/Generated", "app/"],
	["expected-php-client", "tests/Feature/Client/Library", undefined],
] as const;

test.skipIf(!existsSync(sibling)).each(COPIES)(
	"%s is what laravel-openapi tests",
	async (golden, copy, scaffolds) => {
		const from = path.join(import.meta.dir, golden);
		const to = path.join(sibling, copy);
		const expected = [...new Bun.Glob("**/*.txt").scanSync({ cwd: from })]
			.map((name) => name.replaceAll("\\", "/").slice(0, -".txt".length))
			.filter((name) => !(scaffolds && name.startsWith(scaffolds)));
		const found = [...new Bun.Glob("**/*").scanSync({ cwd: to })].map((name) =>
			name.replaceAll("\\", "/"),
		);
		expect(found.toSorted()).toEqual(expected.toSorted());
		const different: string[] = [];
		for (const name of expected) {
			const [wanted, copied] = await Promise.all([
				Bun.file(path.join(from, `${name}.txt`)).text(),
				Bun.file(path.join(to, name)).text(),
			]);
			if (wanted !== copied) {
				different.push(name);
			}
		}
		expect(different, `copy the files of tests/${golden} to ${copy}`).toEqual(
			[],
		);
	},
);

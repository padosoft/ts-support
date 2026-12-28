import { readFileSync } from "node:fs";
import path from "node:path";

/** A place in a source file. */
export interface Place {
	readonly file?: string;
	readonly line?: number;
}

/** Finds the line of a finding. `keys` are tried in order. */
export type Locate = (file: string, keys?: readonly string[]) => Place;

const toPattern = (text: string): string =>
	text.replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&");

/**
 * Reads source files under `root` to give findings a line: the line where one of
 * the keys is written as a property, or else the line of the definition.
 */
export const createLocator = (root: string | undefined): Locate => {
	const cache = new Map<string, readonly string[] | undefined>();
	const readLines = (file: string): readonly string[] | undefined => {
		if (!cache.has(file)) {
			let lines: readonly string[] | undefined;
			try {
				lines = readFileSync(path.resolve(root ?? "", file), "utf-8").split(
					"\n",
				);
			} catch {
				lines = undefined;
			}
			cache.set(file, lines);
		}
		return cache.get(file);
	};

	return (file, keys = []) => {
		const lines = root === undefined ? undefined : readLines(file);
		if (!lines) {
			return {};
		}
		for (const key of keys) {
			const property = new RegExp(
				`(?:^|[{,(]\\s*)\\s*["']?${toPattern(key)}["']?\\s*[:,]`,
				"u",
			);
			const index = lines.findIndex((line) => property.test(line));
			if (index >= 0) {
				return { file, line: index + 1 };
			}
		}
		const index = lines.findIndex((line) =>
			/\bdefine(?:Endpoint|Event)\(/u.test(line),
		);
		return { file, ...(index >= 0 ? { line: index + 1 } : undefined) };
	};
};

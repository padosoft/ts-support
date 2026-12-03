/**
 * Reads configuration vars, keeping the usable part of a partly wrong one.
 * Schemas may come from `zod` or `zod/mini`. Only function imports here: the
 * `z` object of classic zod would put the whole library into the bundle.
 */

import { array, record, string, unknown } from "zod/mini";
import { type $ZodType, type output, safeParse } from "zod/v4/core";
import { defaultLogger, type WorkerLogger } from "./background";

/**
 * Reads a var: returns its usable part, or `undefined` when there is none, and
 * notes in `problems` what it dropped.
 */
export type Reader<T> = (raw: unknown, problems: string[]) => T | undefined;

/**
 * `raw` as `schema` reads it, or `undefined`. A problem names where and why,
 * never the value, which may hold personal data.
 */
export const check = <S extends $ZodType>(
	schema: S,
	raw: unknown,
	path: string,
	problems: string[],
): output<S> | undefined => {
	const result = safeParse(schema, raw);
	if (result.success) return result.data;

	for (const issue of result.error.issues) {
		problems.push(
			`${[path, ...issue.path.map(String)].join(".")}: ${issue.message}`,
		);
	}
	return undefined;
};

/** A list whose invalid, or empty, entries are dropped one by one. */
export const parseList = <S extends $ZodType>(
	item: S,
	raw: unknown,
	path: string,
	problems: string[],
): Exclude<output<S>, undefined>[] | undefined =>
	check(array(unknown()), raw, path, problems)
		?.map((value, index) => check(item, value, `${path}.${index}`, problems))
		.filter(
			(value): value is Exclude<output<S>, undefined> => value !== undefined,
		);

type Fields = Record<string, $ZodType>;

/** An object whose invalid, or unknown, fields are dropped one by one. */
export const parseFields = <F extends Fields>(
	fields: F,
	raw: unknown,
	path: string,
	problems: string[],
): { [K in keyof F]?: output<F[K]> } | undefined => {
	const source = check(record(string(), unknown()), raw, path, problems);
	if (!source) return undefined;

	const valid: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(source)) {
		const field = Object.hasOwn(fields, key) ? fields[key] : undefined;
		if (!field) {
			problems.push(`${path}.${key}: unknown key`);
			continue;
		}
		const parsed = check(field, value, `${path}.${key}`, problems);
		// Left out rather than set to `undefined`, which a spread would copy.
		if (parsed !== undefined) valid[key] = parsed;
	}

	// SAFETY: every value in `valid` came out of the schema of the same name in `fields`.
	return valid as { [K in keyof F]?: output<F[K]> };
};

/** A var from the environment: whatever gets dropped is logged, once per read. */
export const readVar = <T>(
	read: Reader<T>,
	raw: unknown,
	logger?: Pick<WorkerLogger, "warn">,
): T | undefined => {
	if (raw === undefined) return undefined;

	const problems: string[] = [];
	const value = read(raw, problems);
	if (problems.length > 0) {
		(logger ?? defaultLogger()).warn("Invalid configuration", ...problems);
	}
	return value;
};

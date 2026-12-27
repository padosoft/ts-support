import type { AnySchema } from "@padosoft/openapi";

import { isRecord } from "../json";

/** A Standard Schema for an object of options whose named texts are required. */
export const optionsSchema = (
	required: readonly string[],
	optional: readonly string[] = [],
): AnySchema => ({
	"~standard": {
		validate: (value: unknown) => {
			const issues = isRecord(value)
				? [
						...required.filter(
							(name) => typeof value[name] !== "string" || !value[name],
						),
						...optional.filter(
							(name) =>
								value[name] !== undefined && typeof value[name] !== "string",
						),
					].map((name) => ({
						message: `Expected the text "${name}".`,
						path: [name],
					}))
				: [{ message: "Expected an object of options." }];
			return issues.length > 0 ? { issues } : { value };
		},
		vendor: "openapi-cli",
		version: 1,
	},
});

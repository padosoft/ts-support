import { isRecord, type JsonRecord } from "../../json";
import type { Report } from "./classes";
import { listSchemas } from "./json-schema";
import { createNameSet } from "./names";
import type { Registry } from "./registry";

/** The JSON Schema files of the API. */
export interface SchemaFiles {
	/** Every file by name, with its `$schema` and `$id`. */
	readonly contents: () => readonly (readonly [string, string])[];
	/**
	 * The file that holds a schema. A schema that is only a reference uses the
	 * shared file; another one is written under the wanted name.
	 */
	readonly use: (schema: JsonRecord, wanted: string) => string;
}

export const createSchemaFiles = (
	registry: Registry,
	base: string,
	report: Report,
): SchemaFiles => {
	const files = new Map<string, JsonRecord>();
	const names = createNameSet();

	const follow = (schema: JsonRecord): void => {
		for (const node of listSchemas(schema)) {
			const reference = node["$ref"];
			const found =
				typeof reference === "string" ? registry.get(reference) : undefined;
			if (found && !files.has(`${found.name}.json`)) {
				const file = names.take(found.name);
				files.set(`${file}.json`, found.schema);
				follow(found.schema);
			}
		}
	};

	const write = (schema: JsonRecord, wanted: string): string => {
		const known = files.get(wanted);
		if (known && JSON.stringify(known) === JSON.stringify(schema)) {
			return wanted;
		}
		const bare = wanted.replace(/\.json$/u, "");
		const name = names.take(bare);
		if (name !== bare) {
			report(
				"name_clash",
				`Two different schema files are called ${wanted}, or differ only in case.`,
				"Rename one of the endpoints or schemas that give this name.",
			);
		}
		files.set(`${name}.json`, schema);
		follow(schema);
		return `${name}.json`;
	};

	return {
		contents: () =>
			[...files].map(([name, schema]) => [
				name,
				`${JSON.stringify(
					{
						$schema: "https://json-schema.org/draft/2020-12/schema",
						$id: `${base}${name}`,
						...schema,
					},
					null,
					4,
				)}\n`,
			]),
		use: (schema, wanted) => {
			const { $ref: reference } = schema;
			if (
				typeof reference === "string" &&
				Object.keys(schema).length === 1 &&
				isRecord(registry.get(reference))
			) {
				follow(schema);
				return reference;
			}
			return write(schema, wanted);
		},
	};
};

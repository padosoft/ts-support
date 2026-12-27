import type { JsonSchema } from "./json-schema";
import { mapReferences } from "./map-references";

const isRecord = (value: unknown): value is JsonSchema =>
	typeof value === "object" && value !== null;

/**
 * Moves the `$defs` of one part of a larger schema into `definitions`, shared by
 * the whole. When another part already uses a name for something else, all the
 * names of this part get its own name in front.
 *
 * @param part - Name of this part.
 * @param schema - Its JSON Schema. It is not changed.
 * @param definitions - Receives the definitions.
 */
export const shareDefinitions = (
	part: string,
	schema: JsonSchema,
	definitions: JsonSchema,
): JsonSchema => {
	const own = isRecord(schema["$defs"]) ? schema["$defs"] : {};
	const clashes = Object.entries(own).some(
		([name, definition]) =>
			name in definitions &&
			JSON.stringify(definitions[name]) !== JSON.stringify(definition),
	);
	const prefix = clashes ? `${part}_` : "";
	const { $defs, ...rest } = mapReferences(schema, (reference) =>
		reference.replace("#/$defs/", `#/$defs/${prefix}`),
	);

	for (const [name, definition] of Object.entries($defs ?? {})) {
		definitions[`${prefix}${name}`] = definition;
	}

	return rest;
};

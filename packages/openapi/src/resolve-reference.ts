import type { JsonSchema } from "./json-schema";

const isRecord = (value: unknown): value is JsonSchema =>
	typeof value === "object" && value !== null;

/**
 * Follows a `$ref` at the top of a JSON Schema, so `properties` and `required`
 * can be read. Libraries write one for schemas that have a name or contain themselves.
 *
 * @returns The definition with the same `$defs`, or the schema itself when it has no `$ref`.
 */
export const resolveReference = (schema: JsonSchema): JsonSchema => {
	const { $defs: definitions, $ref: reference } = schema;

	if (typeof reference !== "string" || !isRecord(definitions)) {
		return schema;
	}

	const target = definitions[reference.replace("#/$defs/", "")];

	return isRecord(target) ? { ...target, $defs: definitions } : schema;
};

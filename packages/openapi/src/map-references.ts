import type { JsonSchema } from "./json-schema";

/**
 * Copies a JSON Schema and changes its references, for tools that move
 * definitions to another place.
 *
 * @param schema - The schema to copy. It is not changed.
 * @param change - Receives every `$ref` and returns the new one.
 */
export const mapReferences = (
	schema: JsonSchema,
	change: (reference: string) => string,
): JsonSchema => {
	const copy = (value: unknown): unknown => {
		if (Array.isArray(value)) {
			return value.map(copy);
		}
		return typeof value === "object" && value !== null
			? copyObject(value)
			: value;
	};

	const copyObject = (value: object): JsonSchema =>
		Object.fromEntries(
			Object.entries(value).map(([key, child]: [string, unknown]) => [
				key,
				key === "$ref" && typeof child === "string"
					? change(child)
					: copy(child),
			]),
		);

	return copyObject(schema);
};

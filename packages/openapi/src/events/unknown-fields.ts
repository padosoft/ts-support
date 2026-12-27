// Removes the fields of event data that the schema does not know, so that a
// newer sender can talk to an older receiver. The rules are those of the PHP package.

import type { JsonSchema } from "../json-schema";
import { walkUnknownFields } from "../unknown-fields";

const MAX_DEPTH = 64;

/**
 * Drops unknown fields. A field is kept when any branch of `allOf`, `anyOf`,
 * `oneOf`, `if`, `then` or `else` knows it, and every field is kept where
 * `additionalProperties` is true or a schema.
 *
 * @param value - The data as received.
 * @param schema - Its JSON Schema, with local references.
 * @returns The value without unknown fields and the dotted paths of those
 * dropped. `complete` is false when the data was too complex to check.
 */
export const dropUnknownFields = (
	value: unknown,
	schema: JsonSchema,
): {
	readonly complete: boolean;
	readonly dropped: readonly string[];
	readonly value: unknown;
} => {
	const found = walkUnknownFields(schema, value, {
		maxDepth: MAX_DEPTH,
		unions: "any",
	});

	return {
		complete: found.complete,
		dropped: found.unknown.map((path) => ["data", ...path].join(".")),
		value: found.value,
	};
};

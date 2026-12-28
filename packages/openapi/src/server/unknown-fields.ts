import type { JsonSchema, ValidationIssue } from "../internal";
import { toPointer } from "../internal";
import { walkUnknownFields } from "../unknown-fields";

// As deep as a JSON body may be, so that nothing passes unchecked.
const MAX_DEPTH = 64;
/** Enough to say what is wrong, as for events. */
const MAX_ISSUES = 20;

/**
 * Finds the fields a value has and its JSON Schema does not name, at most 20 of
 * them. An
 * object that allows other fields, as a loose object or a record does, has
 * none.
 *
 * A value that would take too long to check gets one `too_complex` issue, so
 * that it is refused instead of passing unchecked.
 *
 * @param schema - JSON Schema with local `$defs`.
 * @param value - The value as sent, before parsing removes unknown fields.
 * @param root - Where the value is in the request, such as `["body"]`.
 */
export const findUnknownFields = (
	schema: JsonSchema,
	value: unknown,
	root: readonly string[],
): ValidationIssue[] => {
	const found = walkUnknownFields(schema, value, {
		maxDepth: MAX_DEPTH,
		maxUnknown: MAX_ISSUES,
		// A body has JSON types; everything else arrives as text.
		text: root[0] !== "body",
		unions: "best",
	});

	if (!found.complete) {
		return [
			{
				code: "too_complex",
				message:
					"This value is too complex to check. Send a smaller or less nested value.",
				path: root.join("."),
				pointer: toPointer(root),
			},
		];
	}

	return found.unknown.map((inside) => {
		const at = [...root, ...inside];

		return {
			code: "unknown_field",
			message: "This field is not part of the request.",
			path: at.join("."),
			pointer: toPointer(at),
		};
	});
};

import type { StandardJSONSchemaV1 } from "@standard-schema/spec";

import { isComposed } from "./composed-schema";
import { mapReferences } from "./map-references";
import type { AnySchema } from "./schema";

export type JsonSchema = Record<string, unknown>;

export type SchemaDirection = "input" | "output";

/** Turns the schemas of one library into JSON Schema. Needed only when the library cannot do it itself. */
export type JsonSchemaConverter = (
	schema: AnySchema,
	direction: SchemaDirection,
) => JsonSchema;

/** Converters by library name, as reported by `schema["~standard"].vendor`. */
export type JsonSchemaConverters = Readonly<
	Record<string, JsonSchemaConverter>
>;

const supportsJsonSchema = (
	schema: AnySchema,
): schema is AnySchema & StandardJSONSchemaV1 =>
	"jsonSchema" in schema["~standard"];

const ROOT_NAME = "__root";

/**
 * Moves a schema that refers to itself with `#` into `$defs`. Otherwise the
 * reference changes meaning when the schema becomes part of a larger document.
 */
const nameRoot = (schema: JsonSchema): JsonSchema => {
	const reference = `#/$defs/${ROOT_NAME}`;
	let refersToRoot = false;
	const { $defs: definitions, ...root } = mapReferences(schema, (current) => {
		if (current !== "#") {
			return current;
		}
		refersToRoot = true;
		return reference;
	});

	return refersToRoot
		? {
				$defs: {
					...(typeof definitions === "object" ? definitions : undefined),
					[ROOT_NAME]: root,
				},
				$ref: reference,
			}
		: schema;
};

/** The `default` values of a schema, each as text, by where it is. */
const listDefaults = (
	value: unknown,
	path: string,
	found: Map<string, string>,
): Map<string, string> => {
	if (typeof value === "object" && value !== null) {
		for (const [key, inner] of Object.entries(value)) {
			if (key === "default") {
				found.set(`${path}/${key}`, JSON.stringify(inner));
			} else {
				listDefaults(inner, `${path}/${key}`, found);
			}
		}
	}

	return found;
};

const dropDefaults = (
	value: unknown,
	path: string,
	kept: ReadonlyMap<string, string>,
): unknown => {
	if (Array.isArray(value)) {
		return value.map((inner, index) =>
			dropDefaults(inner, `${path}/${index}`, kept),
		);
	}

	if (typeof value !== "object" || value === null) {
		return value;
	}

	return Object.fromEntries(
		Object.entries(value).flatMap(([key, inner]) => {
			const at = `${path}/${key}`;

			if (key !== "default") {
				return [[key, dropDefaults(inner, at, kept)]];
			}

			return kept.get(at) === JSON.stringify(inner) ? [[key, inner]] : [];
		}),
	);
};

/**
 * A default made by a function, such as the time now or a random id, would make
 * the model differ from run to run. It shows as a value that changes when the
 * schema is converted again a moment later, and is left out.
 */
const steadyDefaults = (convert: () => JsonSchema): JsonSchema => {
	const first = convert();

	if (listDefaults(first, "", new Map()).size === 0) {
		return first;
	}

	const start = Date.now();

	while (Date.now() === start) {
		// A time of day changes within a millisecond.
	}

	// SAFETY: an object stays an object.
	return dropDefaults(
		first,
		"",
		listDefaults(convert(), "", new Map()),
	) as JsonSchema;
};

/** On a schema that converts what it is given before it checks it. */
export const CONVERTS = "x-converts";

/**
 * Keeps in a Zod conversion what the check for unknown fields needs and plain
 * JSON Schema loses: which schemas convert, and which objects are open. The mark
 * on an open object also stops Zod from merging it away in an intersection.
 */
const markForChecking = ({
	jsonSchema,
	zodSchema,
}: {
	readonly jsonSchema: JsonSchema;
	readonly zodSchema?: unknown;
}): void => {
	const { _zod: internals } = Object(zodSchema);
	const { coerce, in: before, type } = Object(Object(internals).def);
	const { _zod: inner } = Object(before);

	if (
		coerce === true ||
		(type === "pipe" && Object(Object(inner).def).type === "transform")
	) {
		jsonSchema[CONVERTS] = true;
	}

	const { additionalProperties: extra } = jsonSchema;

	if (
		typeof extra === "object" &&
		extra !== null &&
		Object.keys(extra).length === 0
	) {
		jsonSchema["x-open"] = true;
	}
};

const normalize = ({ $schema: _dialect, ...schema }: JsonSchema): JsonSchema =>
	nameRoot(schema);

/**
 * Turns any Standard Schema into JSON Schema 2020-12. References always point
 * to `$defs`, never to the whole schema.
 *
 * @param schema - The schema to convert.
 * @param direction - `input` for what callers send, `output` for what they receive.
 * @param converters - Converters for libraries without Standard JSON Schema support.
 * @param checking - For the check for unknown fields, not for documents.
 * @throws {Error} When the library has no support and no converter was given.
 */
export const toJsonSchema = (
	schema: AnySchema,
	direction: SchemaDirection,
	converters: JsonSchemaConverters = {},
	checking = false,
): JsonSchema => {
	if (isComposed(schema)) {
		return schema["~compose"](direction, (part) =>
			toJsonSchema(part, direction, converters, checking),
		);
	}

	const { vendor } = schema["~standard"];
	const convert = converters[vendor];

	if (convert) {
		return normalize(steadyDefaults(() => convert(schema, direction)));
	}

	if (supportsJsonSchema(schema)) {
		const { jsonSchema } = schema["~standard"];

		return normalize(
			steadyDefaults(() =>
				jsonSchema[direction]({
					target: "draft-2020-12",
					...(checking
						? { libraryOptions: { override: markForChecking } }
						: undefined),
				}),
			),
		);
	}

	throw new Error(
		`Expected "${vendor}" schemas to support Standard JSON Schema. Add a converter for "${vendor}".`,
	);
};

import { isRecord, type JsonRecord, toList, toRecord } from "../../json";

const LISTS = new Set(["allOf", "anyOf", "oneOf", "prefixItems"]);
const MAPS = new Set(["$defs", "patternProperties", "properties"]);
const SINGLES = new Set([
	"additionalProperties",
	"contains",
	"else",
	"if",
	"items",
	"not",
	"propertyNames",
	"then",
	"unevaluatedProperties",
]);
/** Documentation that the runtime does not read, and that its walk could take for a schema. */
const DROPPED = new Set([
	"$anchor",
	"$id",
	"$schema",
	"default",
	"example",
	"examples",
]);

/**
 * Copies a schema and changes every schema inside it. Values that are not
 * schemas, such as `const` or `enum`, stay as they are.
 */
export const mapSchema = (
	schema: unknown,
	change: (node: JsonRecord) => JsonRecord,
): unknown => {
	if (!isRecord(schema)) {
		return schema;
	}
	const child = (value: unknown): unknown => mapSchema(value, change);
	return change(
		Object.fromEntries(
			Object.entries(schema).map(([key, value]) => {
				if (LISTS.has(key)) {
					return [key, toList(value).map(child)];
				}
				if (MAPS.has(key)) {
					return [
						key,
						Object.fromEntries(
							Object.entries(toRecord(value)).map(([name, entry]) => [
								name,
								child(entry),
							]),
						),
					];
				}
				return [key, SINGLES.has(key) ? child(value) : value];
			}),
		),
	);
};

/** Every schema inside a schema, itself included. References are not followed. */
export const listSchemas = (schema: unknown): JsonRecord[] => {
	const found: JsonRecord[] = [];
	mapSchema(schema, (node) => {
		found.push(node);
		return node;
	});
	return found;
};

/**
 * Removes documentation and closes every object that names its fields, as the
 * runtime asks of a request.
 */
export const normalizeSchema = (schema: unknown): JsonRecord =>
	toRecord(
		mapSchema(schema, (node) => {
			const kept = Object.fromEntries(
				Object.entries(node).filter(([key]) => !DROPPED.has(key)),
			);
			return kept["properties"] !== undefined &&
				kept["additionalProperties"] === undefined &&
				kept["unevaluatedProperties"] === undefined
				? { ...kept, additionalProperties: false }
				: kept;
		}),
	);

/** The `type` keyword as a list. */
export const typesOf = (schema: JsonRecord): string[] => {
	const { type } = schema;
	return (Array.isArray(type) ? type : [type]).filter(
		(entry): entry is string => typeof entry === "string",
	);
};

/** The schema without `null`, and whether `null` was allowed. */
export const splitNullable = (
	schema: JsonRecord,
): { readonly nullable: boolean; readonly schema: JsonRecord } => {
	const types = typesOf(schema);
	if (types.length > 1 && types.includes("null")) {
		const rest = types.filter((type) => type !== "null");
		return {
			nullable: true,
			schema: { ...schema, type: rest.length === 1 ? rest[0] : rest },
		};
	}
	for (const key of ["anyOf", "oneOf"]) {
		const options = toList(schema[key]).map(toRecord);
		const rest = options.filter((option) => option["type"] !== "null");
		const [only] = rest;
		if (only && rest.length === 1 && options.length === 2) {
			const inner = splitNullable(only);
			return { nullable: true, schema: inner.schema };
		}
	}
	return { nullable: false, schema };
};

/** True for a text, number or boolean, which gets no schema file of its own. */
export const isScalarSchema = (schema: JsonRecord): boolean => {
	const { schema: inner } = splitNullable(schema);
	if (
		["$ref", "additionalProperties", "items", "properties"].some(
			(key) => inner[key] !== undefined,
		)
	) {
		return false;
	}
	const types = typesOf(inner);
	if (types.length > 0) {
		return types.every((type) => type !== "object" && type !== "array");
	}
	return inner["enum"] !== undefined || inner["const"] !== undefined;
};

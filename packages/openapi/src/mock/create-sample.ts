import type { JsonSchema } from "../index";

const FORMATS: Readonly<Record<string, string>> = {
	date: "2026-03-16",
	"date-time": "2026-03-16T09:30:00Z",
	email: "ada@example.com",
	time: "09:30:00",
	uri: "https://example.com",
	uuid: "00000000-0000-4000-8000-000000000001",
};

const MAX_DEPTH = 8;

const isRecord = (value: unknown): value is JsonSchema =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const readNumber = (value: unknown): number | undefined =>
	typeof value === "number" ? value : undefined;

const sampleNumber = (schema: JsonSchema): number => {
	const minimum = readNumber(schema["minimum"]);
	const above = readNumber(schema["exclusiveMinimum"]);
	const maximum = readNumber(schema["maximum"]);
	const value = minimum ?? (above === undefined ? 1 : above + 1);
	return maximum === undefined ? value : Math.min(value, maximum);
};

const sampleString = (schema: JsonSchema): string => {
	const { format, maxLength, minLength } = schema;
	if (typeof format === "string" && FORMATS[format]) {
		return FORMATS[format];
	}
	const text = "text".padEnd(readNumber(minLength) ?? 0, "t");
	return text.slice(0, readNumber(maxLength) ?? text.length);
};

/** Values the schema itself suggests, best first. */
const readFixedValues = ({
	const: constant,
	default: fallback,
	enum: options,
	examples,
}: JsonSchema): unknown[] =>
	[
		constant,
		...(Array.isArray(examples) ? examples : []),
		fallback,
		...(Array.isArray(options) ? options : []),
	].filter((value) => value !== undefined);

/**
 * Builds a small valid value for a JSON Schema. The same schema always gives
 * the same value.
 *
 * @param schema - The schema to satisfy.
 * @param includeOptional - Adds optional properties too.
 */
export const createSample = (
	schema: JsonSchema,
	includeOptional = true,
): unknown => {
	const definitions = isRecord(schema["$defs"]) ? schema["$defs"] : {};

	// one branch per JSON Schema type reads better together
	const build = (current: JsonSchema, depth: number): unknown => {
		const { $ref: reference, anyOf, oneOf, type } = current;
		if (typeof reference === "string") {
			const target = definitions[reference.split("/").at(-1) ?? ""];
			return isRecord(target) && depth < MAX_DEPTH
				? build(target, depth + 1)
				: null;
		}
		const [fixed] = readFixedValues(current);
		if (fixed !== undefined) {
			return fixed;
		}
		const [variant] = [anyOf, oneOf].find(Array.isArray) ?? [];
		if (isRecord(variant)) {
			return build(variant, depth + 1);
		}
		switch (Array.isArray(type) ? type[0] : type) {
			case "array": {
				const { items, minItems } = current;
				const count = Math.max(
					readNumber(minItems) ?? 0,
					depth < MAX_DEPTH ? 1 : 0,
				);
				return isRecord(items)
					? Array.from({ length: count }, () => build(items, depth + 1))
					: [];
			}
			case "boolean": {
				return true;
			}
			case "integer":
			case "number": {
				return sampleNumber(current);
			}
			case "null": {
				return null;
			}
			case "object": {
				const { properties, required } = current;
				const names = Array.isArray(required) ? required : [];
				return Object.fromEntries(
					Object.entries(isRecord(properties) ? properties : {})
						.filter(([name]) => includeOptional || names.includes(name))
						.map(([name, property]) => [
							name,
							isRecord(property) ? build(property, depth + 1) : null,
						]),
				);
			}
			case "string": {
				return sampleString(current);
			}
			default: {
				return null;
			}
		}
	};
	return build(schema, 0);
};

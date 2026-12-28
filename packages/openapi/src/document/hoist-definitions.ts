import type { JsonSchema, SchemaDirection } from "../internal";
import { mapReferences } from "../internal";

const LOCAL_REFERENCE = "#/$defs/";

const isRecord = (value: unknown): value is JsonSchema =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const readDefinitions = (schema: JsonSchema): Record<string, JsonSchema> => {
	const { $defs: definitions } = schema;
	return isRecord(definitions)
		? Object.fromEntries(
				Object.entries(definitions).filter(
					(entry): entry is [string, JsonSchema] => isRecord(entry[1]),
				),
			)
		: {};
};

/** Copies a schema without `$defs`, pointing its references to `components`. */
const rewriteReferences = (
	schema: JsonSchema,
	names: ReadonlyMap<string, string>,
): JsonSchema => {
	const { $defs: _definitions, ...rest } = mapReferences(
		schema,
		(reference) => {
			if (!reference.startsWith(LOCAL_REFERENCE)) {
				return reference;
			}
			const name = reference.slice(LOCAL_REFERENCE.length);
			return `#/components/schemas/${names.get(name) ?? name}`;
		},
	);
	return rest;
};

/** Names made by a library or by `toJsonSchema`, for schemas nobody named. */
const isGenerated = (name: string): boolean => name.startsWith("__");

/**
 * Moves the `$defs` of a JSON Schema into a shared place and rewrites the
 * references, because OpenAPI keeps shared schemas in `components`.
 *
 * What a client sends and what it receives can differ, for example when a field
 * has a default. The second variant then gets `Input` or `Output` after its name.
 * Schemas without a name of their own get a number instead.
 *
 * @param schema - A JSON Schema with local `$defs`.
 * @param direction - Whether the schema describes a request or a response.
 * @param components - Receives every definition by name.
 * @throws {Error} When two unrelated schemas use the same name.
 */
export const hoistDefinitions = (
	schema: JsonSchema,
	direction: SchemaDirection,
	components: Record<string, JsonSchema>,
): JsonSchema => {
	const definitions = readDefinitions(schema);
	const hasOther = (name: string, definition: JsonSchema): boolean => {
		const known = components[name];
		return (
			known !== undefined &&
			JSON.stringify(known) !== JSON.stringify(definition)
		);
	};

	const chooseNames = (attempt: number): ReadonlyMap<string, string> => {
		const names = new Map(
			Object.keys(definitions)
				.filter(isGenerated)
				.map((name) => [name, attempt === 1 ? name : `${name}_${attempt}`]),
		);
		// Renaming one schema changes the ones that refer to it, so repeat until nothing changes.
		let previousSize = -1;
		while (names.size !== previousSize) {
			previousSize = names.size;
			for (const [name, definition] of Object.entries(definitions)) {
				if (
					!names.has(name) &&
					hasOther(name, rewriteReferences(definition, names))
				) {
					names.set(
						name,
						`${name}${direction === "input" ? "Input" : "Output"}`,
					);
				}
			}
		}
		return names;
	};
	const findClashes = (names: ReadonlyMap<string, string>): string[] =>
		Object.entries(definitions)
			.filter(([name, definition]) =>
				hasOther(names.get(name) ?? name, rewriteReferences(definition, names)),
			)
			.map(([name]) => name);

	let attempt = 1;
	let names = chooseNames(attempt);
	let clashes = findClashes(names);
	while (clashes.some(isGenerated)) {
		attempt += 1;
		names = chooseNames(attempt);
		clashes = findClashes(names);
	}
	if (clashes.length > 0) {
		throw new Error(
			`Expected one schema named "${clashes[0]}", found two different ones.`,
		);
	}

	for (const [name, definition] of Object.entries(definitions)) {
		components[names.get(name) ?? name] = rewriteReferences(definition, names);
	}
	return rewriteReferences(schema, names);
};

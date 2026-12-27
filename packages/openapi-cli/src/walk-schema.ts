import { isRecord, type JsonRecord, toList, toRecord } from "./json";

/** Follows `$ref` into `$defs`. Keywords beside the reference are kept. */
export const dereference = (
	schema: JsonRecord,
	definitions: JsonRecord,
): JsonRecord => {
	const seen = new Set<string>();
	let current = schema;
	while (typeof current["$ref"] === "string") {
		const { $ref: reference, ...rest } = current;
		if (seen.has(reference)) {
			return current;
		}
		seen.add(reference);
		const target = definitions[reference.replace("#/$defs/", "")];
		if (!isRecord(target)) {
			return current;
		}
		current = { ...target, ...rest };
	}
	return current;
};

/** One schema inside another, with where its value is. */
export interface SchemaNode {
	/** Names from the root. `[]` is any item and `*` any key. */
	readonly path: readonly string[];
	readonly schema: JsonRecord;
}

const listChildren = (schema: JsonRecord): [string | undefined, unknown][] => [
	...Object.entries(toRecord(schema["properties"])),
	...["anyOf", "oneOf", "allOf"].flatMap((key) =>
		toList(schema[key]).map((option): [undefined, unknown] => [
			undefined,
			option,
		]),
	),
	...toList(schema["prefixItems"]).map((item): [string, unknown] => [
		"[]",
		item,
	]),
	["[]", schema["items"]],
	["*", schema["additionalProperties"]],
];

/** Lists every schema inside a JSON Schema, itself included. Recursion stops. */
export const walkSchema = (root: JsonRecord): readonly SchemaNode[] => {
	const definitions = toRecord(root["$defs"]);
	const nodes: SchemaNode[] = [];
	const open = new Set<string>();
	const visit = (node: JsonRecord, path: readonly string[]): void => {
		const reference = node["$ref"];
		if (typeof reference === "string") {
			if (open.has(reference)) {
				return;
			}
			open.add(reference);
		}
		const schema = dereference(node, definitions);
		nodes.push({ path, schema });
		for (const [name, child] of listChildren(schema)) {
			if (isRecord(child)) {
				visit(child, name === undefined ? path : [...path, name]);
			}
		}
		if (typeof reference === "string") {
			open.delete(reference);
		}
	};
	visit(root, []);
	return nodes;
};

/** True when the value that the segments name can exist in this schema. */
export const hasPointer = (
	root: JsonRecord,
	segments: readonly string[],
): boolean => {
	const definitions = toRecord(root["$defs"]);
	const find = (
		node: JsonRecord,
		rest: readonly string[],
		depth: number,
	): boolean => {
		const schema = dereference(node, definitions);
		const [segment, ...after] = rest;
		if (segment === undefined) {
			return true;
		}
		if (depth > 32) {
			return false;
		}
		const next: unknown[] = [];
		const property = toRecord(schema["properties"])[segment];
		next.push(property);
		if (property === undefined) {
			next.push(schema["additionalProperties"]);
		}
		if (/^\d+$/u.test(segment)) {
			next.push(
				toList(schema["prefixItems"])[Number(segment)],
				schema["items"],
			);
		}
		const options = ["anyOf", "oneOf", "allOf"].flatMap((key) =>
			toList(schema[key]),
		);
		return (
			next.some((child) => isRecord(child) && find(child, after, depth + 1)) ||
			options.some(
				(option) => isRecord(option) && find(option, rest, depth + 1),
			)
		);
	};
	return find(root, segments, 0);
};

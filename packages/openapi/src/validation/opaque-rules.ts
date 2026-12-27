import type { AnySchema } from "../internal";
import { toPointer } from "../internal";

import type { OpaqueRule } from "./adapter";

type Definition = Readonly<Record<string, unknown>>;

const isRecord = (value: unknown): value is Definition =>
	typeof value === "object" && value !== null;

/** The internal definition of a Zod 4 schema or check. */
const readDefinition = (value: unknown): Definition | undefined => {
	if (!(isRecord(value) || typeof value === "function")) {
		return undefined;
	}

	const internals: unknown = Reflect.get(value, "_zod");

	return isRecord(internals) && isRecord(internals["def"])
		? internals["def"]
		: undefined;
};

/** What one check of a schema, or the schema itself, hides from JSON Schema. */
const readRule = (
	definition: Definition,
	isCheck: boolean,
): OpaqueRule["kind"] | undefined => {
	const { check, fn, pattern, type } = definition;

	if (type === "custom") {
		return isCheck ? "refine" : "custom";
	}

	if (check === "custom") {
		return "superRefine";
	}

	// `trim`, `toLowerCase` and `overwrite` change the value.
	if (check === "overwrite" || type === "transform") {
		return "transform";
	}

	// A format checked by a function, not by a pattern.
	return check === "string_format" && fn !== undefined && pattern === undefined
		? "custom"
		: undefined;
};

/** The schemas inside a definition, with the part of the value each is for. */
const readChildren = (
	definition: Definition,
): [string | undefined, unknown][] => {
	const children: [string | undefined, unknown][] = [];
	const { getter, items, options, shape, type } = definition;

	if (isRecord(shape)) {
		children.push(...Object.entries(shape));
	}

	for (const key of ["element", "valueType", "catchall", "rest"]) {
		children.push(["*", definition[key]]);
	}

	for (const key of ["innerType", "in", "out", "left", "right", "keyType"]) {
		children.push([undefined, definition[key]]);
	}

	for (const [index, item] of (Array.isArray(items) ? items : []).entries()) {
		children.push([String(index), item]);
	}

	for (const option of Array.isArray(options) ? options : []) {
		children.push([undefined, option]);
	}

	if (type === "lazy" && typeof getter === "function") {
		children.push([undefined, getter()]);
	}

	return children;
};

/**
 * Lists the rules of a Zod 4 schema that JSON Schema cannot express: `refine`,
 * `superRefine`, `transform` (also `preprocess`, `trim` and codecs) and custom
 * schemas or formats. A server in another language would not check them.
 */
export const findOpaqueRules = (schema: AnySchema): readonly OpaqueRule[] => {
	const rules: OpaqueRule[] = [];
	const open = new Set<unknown>();
	const seen = new Set<string>();

	const add = (kind: OpaqueRule["kind"] | undefined, path: string[]): void => {
		if (!kind) {
			return;
		}

		const pointer = toPointer(path);
		const key = `${kind} ${pointer}`;

		if (!seen.has(key)) {
			seen.add(key);
			rules.push({ kind, pointer });
		}
	};

	const visit = (node: unknown, path: string[]): void => {
		const definition = readDefinition(node);

		// A schema already being read contains itself.
		if (!definition || open.has(definition)) {
			return;
		}

		open.add(definition);
		add(readRule(definition, false), path);

		if (typeof definition["transform"] === "function") {
			add("transform", path);
		}

		const { checks } = definition;

		for (const check of Array.isArray(checks) ? checks : []) {
			const found = readDefinition(check);

			if (found) {
				add(readRule(found, true), path);
			}
		}

		for (const [segment, child] of readChildren(definition)) {
			visit(child, segment === undefined ? path : [...path, segment]);
		}

		open.delete(definition);
	};

	visit(schema, []);

	return rules;
};

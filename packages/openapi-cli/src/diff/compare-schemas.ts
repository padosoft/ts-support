import type { JsonSchema } from "@padosoft/openapi";

import {
	compareText,
	isRecord,
	type JsonRecord,
	toList,
	toRecord,
} from "../json";
import type { DiffCode } from "../pages";
import type { Direction, Reporter } from "./changes";

/** Keywords that describe a schema without changing what it accepts. */
const ANNOTATIONS = new Set([
	"$comment",
	"$defs",
	"$id",
	"$schema",
	"default",
	"deprecated",
	"description",
	"examples",
	"readOnly",
	"title",
	"writeOnly",
]);

const UPPER = [
	"maxItems",
	"maxLength",
	"maxProperties",
	"maximum",
	"exclusiveMaximum",
] as const;
const LOWER = [
	"minItems",
	"minLength",
	"minProperties",
	"minimum",
	"exclusiveMinimum",
] as const;

/** Keywords this module judges. Any other one that differs cannot be compared. */
const KNOWN = new Set<string>([
	...UPPER,
	...LOWER,
	"additionalProperties",
	"const",
	"enum",
	"format",
	"items",
	"multipleOf",
	"pattern",
	"properties",
	"required",
	"type",
	"uniqueItems",
]);

const isAnnotation = (key: string): boolean =>
	ANNOTATIONS.has(key) || (key.startsWith("x-") && key !== "x-open-enum");

interface Side {
	readonly definitions: JsonRecord;
	readonly schema: unknown;
}

/**
 * Text of what a schema accepts: references are written out, names sorted and
 * annotations left out. A reference back to itself is written as its depth.
 */
const canonical = (
	value: unknown,
	definitions: JsonRecord,
	open: readonly string[] = [],
	withDefaults = false,
): string => {
	const inner = (item: unknown, stack: readonly string[] = open): string =>
		canonical(item, definitions, stack, withDefaults);
	if (Array.isArray(value)) {
		return `[${value.map((item) => inner(item)).join(",")}]`;
	}
	if (!isRecord(value)) {
		return JSON.stringify(value) ?? "undefined";
	}
	const { $ref: reference } = value;
	if (typeof reference === "string") {
		const depth = open.indexOf(reference);
		if (depth >= 0) {
			return `#${depth}`;
		}
		const target = definitions[reference.replace("#/$defs/", "")];
		if (isRecord(target)) {
			const { $ref: _reference, ...rest } = value;
			return inner({ ...target, ...rest }, [...open, reference]);
		}
	}
	const entries = Object.entries(value)
		.filter(
			([key]) => !isAnnotation(key) || (withDefaults && key === "default"),
		)
		.toSorted(([left], [right]) => compareText(left, right))
		.map(([key, item]) => {
			// Names of properties are not keywords, so none of them is left out.
			const text =
				key === "properties" && isRecord(item)
					? Object.keys(item)
							.toSorted(compareText)
							.map((name) => `${JSON.stringify(name)}:${inner(item[name])}`)
							.join(",")
					: inner(item);
			return `${JSON.stringify(key)}:${text}`;
		});
	return `{${entries.join(",")}}`;
};

/** A schema as a list of alternative shapes, with `null` apart. */
interface Shape {
	readonly nullable: boolean;
	/** Set when the schema mixes alternatives with other rules. */
	readonly unreadable: boolean;
	readonly variants: readonly JsonRecord[];
}

const toShape = (input: unknown, definitions: JsonRecord): Shape => {
	const variants: JsonRecord[] = [];
	let nullable = false;
	let unreadable = false;
	const seen = new Set<string>();
	const visit = (value: unknown): void => {
		if (value === false) {
			return;
		}
		let schema = value === true ? {} : toRecord(value);
		while (typeof schema["$ref"] === "string") {
			const { $ref: reference, ...rest } = schema;
			const target = definitions[String(reference).replace("#/$defs/", "")];
			if (!isRecord(target) || seen.has(String(reference))) {
				unreadable = true;
				return;
			}
			seen.add(String(reference));
			schema = { ...target, ...rest };
		}
		const { allOf, anyOf, oneOf, type, ...rest } = schema;
		const options = anyOf ?? oneOf;
		const siblings = Object.keys(rest).filter((key) => !isAnnotation(key));
		if (options !== undefined || allOf !== undefined) {
			const list = toList(options ?? allOf);
			if (
				siblings.length > 0 ||
				type !== undefined ||
				(options === undefined && list.length !== 1)
			) {
				unreadable = true;
				return;
			}
			for (const option of list) {
				visit(option);
			}
			return;
		}
		if (Array.isArray(type)) {
			for (const name of type) {
				visit({ ...rest, type: name });
			}
			return;
		}
		if (type === "null" || ("const" in rest && rest["const"] === null)) {
			nullable = true;
			return;
		}
		const values = toList(rest["enum"]);
		if (values.includes(null)) {
			nullable = true;
			variants.push({
				...rest,
				...(type === undefined ? undefined : { type }),
				enum: values.filter((item) => item !== null),
			});
			return;
		}
		variants.push(type === undefined ? rest : { ...rest, type });
	};
	visit(input);
	return { nullable, unreadable, variants: mergeLiterals(variants) };
};

/** `"a" | "b"` written as two constants means the same as one enum. */
const mergeLiterals = (
	variants: readonly JsonRecord[],
): readonly JsonRecord[] => {
	const literal = (schema: JsonRecord): boolean =>
		("const" in schema || "enum" in schema) &&
		Object.keys(schema).every(
			(key) => isAnnotation(key) || ["const", "enum", "type"].includes(key),
		);
	const types = new Set(variants.map((schema) => schema["type"]));
	if (variants.length < 2 || types.size > 1 || !variants.every(literal)) {
		return variants;
	}
	const [type] = types;
	return [
		{
			...(type === undefined ? undefined : { type }),
			enum: variants.flatMap((schema) => valuesOf(schema) ?? []),
		},
	];
};

const valuesOf = (schema: JsonRecord): readonly unknown[] | undefined => {
	if ("const" in schema) {
		return [schema["const"]];
	}
	return Array.isArray(schema["enum"]) ? schema["enum"] : undefined;
};

const typeOf = (schema: JsonRecord): string | undefined => {
	const { type } = schema;
	if (typeof type === "string") {
		return type;
	}
	const types = new Set((valuesOf(schema) ?? []).map((value) => typeof value));
	if (types.size === 1) {
		return [...types][0];
	}
	if (schema["properties"] !== undefined) {
		return "object";
	}
	return schema["items"] === undefined ? undefined : "array";
};

/**
 * Whether a schema without a list of values takes this value, or `undefined`
 * when that cannot be judged.
 */
const accepts = (schema: JsonRecord, value: unknown): boolean | undefined => {
	const holds = (key: string, test: (limit: number) => boolean): boolean =>
		typeof schema[key] !== "number" || test(schema[key]);
	if (typeof value === "string") {
		const length = [...value].length;
		const { format, pattern } = schema;
		const fits =
			holds("minLength", (limit) => length >= limit) &&
			holds("maxLength", (limit) => length <= limit);
		if (!fits) {
			return false;
		}
		if (format !== undefined) {
			return undefined;
		}
		if (typeof pattern !== "string") {
			return true;
		}
		try {
			return new RegExp(pattern, "u").test(value);
		} catch {
			return undefined;
		}
	}
	if (typeof value === "number") {
		const { format, multipleOf } = schema;
		const fits =
			holds("minimum", (limit) => value >= limit) &&
			holds("maximum", (limit) => value <= limit) &&
			holds("exclusiveMinimum", (limit) => value > limit) &&
			holds("exclusiveMaximum", (limit) => value < limit);
		if (!fits) {
			return false;
		}
		if (format !== undefined) {
			return undefined;
		}
		if (typeof multipleOf !== "number") {
			return true;
		}
		// Only whole numbers divide without rounding.
		return Number.isInteger(multipleOf) && Number.isInteger(value)
			? value % multipleOf === 0
			: undefined;
	}
	return typeof value === "boolean" ? true : undefined;
};

/** What tells a variant of a union apart from the others. */
const keyOf = (schema: JsonRecord, definitions: JsonRecord): string => {
	const properties = toRecord(schema["properties"]);
	const tags = Object.keys(properties)
		.toSorted(compareText)
		.flatMap((name) => {
			const { const: value, enum: values } =
				toShape(properties[name], definitions).variants[0] ?? {};
			const list = toList(values);
			const tag = value ?? (list.length === 1 ? list[0] : undefined);
			return tag === undefined ? [] : [`${name}=${JSON.stringify(tag)}`];
		});
	const type = typeOf(schema);
	return `${type === "integer" ? "number" : type}:${tags.join(",")}`;
};

interface Bound {
	readonly exclusive: boolean;
	readonly value: number;
}

const boundOf = (
	schema: JsonRecord,
	inclusive: string,
	exclusive: string,
): Bound | undefined => {
	const low = schema[exclusive];
	if (typeof low === "number") {
		return { exclusive: true, value: low };
	}
	const value = schema[inclusive];
	return typeof value === "number" ? { exclusive: false, value } : undefined;
};

/** Negative when the first upper bound lets fewer values through. */
const compareUpper = (
	left: Bound | undefined,
	right: Bound | undefined,
): number => {
	if (!(left && right)) {
		return Number(!left) - Number(!right);
	}
	return (
		Math.sign(left.value - right.value) ||
		Number(right.exclusive) - Number(left.exclusive)
	);
};

/**
 * Compares what two schemas accept, for one direction. A request that accepts
 * less breaks callers, and so does an answer that may hold more.
 */
export const createSchemaComparer = (
	direction: Direction,
	reporter: Reporter,
	before: JsonSchema,
	after: JsonSchema,
): ((location: string) => void) => {
	const oldDefinitions = toRecord(before["$defs"]);
	const newDefinitions = toRecord(after["$defs"]);
	const open = new Set<string>();
	// A default of a request is what the server does when nothing is sent.
	const withDefaults = direction === "request";

	/** The value a schema stands for when it is left out. */
	const defaultOf = (value: unknown, definitions: JsonRecord): string => {
		const schema = toRecord(value);
		const reference = schema["$ref"];
		const target =
			typeof reference === "string"
				? toRecord(definitions[reference.replace("#/$defs/", "")])
				: {};
		return JSON.stringify(schema["default"] ?? target["default"]) ?? "none";
	};

	/** The new schema accepts fewer values. */
	const narrow = (code: DiffCode, at: string, message: string): void => {
		if (direction === "request") {
			reporter.add(code, at, message);
		} else {
			reporter.allow(at, message);
		}
	};
	/** The new schema accepts more values. */
	const widen = (
		code: DiffCode,
		at: string,
		message: string,
		compatibility: "breaking" | "warning" = "breaking",
	): void => {
		if (direction === "response") {
			reporter.add(code, at, message, compatibility);
		} else {
			reporter.allow(at, message);
		}
	};
	const cannot = (at: string, what: string): void => {
		reporter.add("cannot_compare", at, `Cannot compare ${what} of ${at}.`);
	};
	const tighten = (at: string, what: string): void => {
		narrow("limit_tightened", at, `The ${what} of ${at} is tighter.`);
	};
	const loosen = (at: string, what: string): void => {
		widen("limit_loosened", at, `The ${what} of ${at} is looser.`, "warning");
	};

	const compareEnums = (a: JsonRecord, b: JsonRecord, at: string): void => {
		const old = valuesOf(a)?.map((value) => JSON.stringify(value));
		const next = valuesOf(b)?.map((value) => JSON.stringify(value));
		const wasOpen = a["x-open-enum"] !== undefined;
		if (old && next) {
			const removed = old.filter((value) => !next.includes(value));
			const added = next.filter((value) => !old.includes(value));
			if (removed.length > 0) {
				narrow(
					"enum_value_removed",
					at,
					`${at} no longer takes ${removed.join(", ")}.`,
				);
			}
			if (added.length > 0) {
				if (wasOpen) {
					reporter.allow(at, `${at} may now also be ${added.join(", ")}.`);
				} else {
					widen(
						"enum_value_added",
						at,
						`${at} may now also be ${added.join(", ")}.`,
					);
				}
			}
		} else if (next) {
			narrow("enum_value_removed", at, `${at} is now limited to fixed values.`);
		} else if (old) {
			// Any value is only any value when nothing else limits it.
			const verdicts = (valuesOf(a) ?? []).map((value) => accepts(b, value));
			if (direction === "request" && verdicts.includes(undefined)) {
				cannot(at, "the old values with the new rules");
			} else if (direction === "request" && verdicts.includes(false)) {
				narrow(
					"enum_value_removed",
					at,
					`${at} no longer takes every value it listed.`,
				);
			} else {
				widen("enum_value_added", at, `${at} may now hold any value.`);
			}
		}
	};

	const compareLimits = (a: JsonRecord, b: JsonRecord, at: string): void => {
		const judge = (difference: number, what: string): void => {
			if (difference < 0) {
				tighten(at, what);
			} else if (difference > 0) {
				loosen(at, what);
			}
		};
		for (const key of ["maxItems", "maxLength", "maxProperties"]) {
			judge(compareUpper(boundOf(b, key, ""), boundOf(a, key, "")), key);
		}
		for (const key of ["minItems", "minLength", "minProperties"]) {
			const least = (schema: JsonRecord): number => Number(schema[key] ?? 0);
			judge(Math.sign(least(a) - least(b)), key);
		}
		judge(
			compareUpper(
				boundOf(b, "maximum", "exclusiveMaximum"),
				boundOf(a, "maximum", "exclusiveMaximum"),
			),
			"largest value",
		);
		const negate = (bound: Bound | undefined): Bound | undefined =>
			bound && { exclusive: bound.exclusive, value: -bound.value };
		judge(
			compareUpper(
				negate(boundOf(b, "minimum", "exclusiveMinimum")),
				negate(boundOf(a, "minimum", "exclusiveMinimum")),
			),
			"smallest value",
		);
		for (const key of ["multipleOf", "pattern", "format"]) {
			if (a[key] === b[key]) {
				continue;
			}
			if (a[key] === undefined) {
				tighten(at, key);
			} else if (b[key] === undefined) {
				loosen(at, key);
			} else {
				cannot(at, `the ${key}`);
			}
		}
		if (Boolean(a["uniqueItems"]) !== Boolean(b["uniqueItems"])) {
			(b["uniqueItems"] ? tighten : loosen)(at, "uniqueItems");
		}
	};

	const compareObjects = (a: JsonRecord, b: JsonRecord, at: string): void => {
		const old = toRecord(a["properties"]);
		const next = toRecord(b["properties"]);
		const wasRequired = new Set(toList(a["required"]));
		const isRequired = new Set(toList(b["required"]));
		const names = [...new Set([...Object.keys(old), ...Object.keys(next)])];
		for (const name of names.toSorted(compareText)) {
			const inner = `${at}.${name}`;
			if (!Object.hasOwn(next, name)) {
				reporter.add("field_removed", inner, `${inner} is gone.`);
			} else if (!Object.hasOwn(old, name)) {
				if (direction === "request" && isRequired.has(name)) {
					reporter.add(
						"field_added_required",
						inner,
						`${inner} is new and required.`,
					);
				} else {
					reporter.allow(inner, `${inner} is new.`);
				}
			} else {
				if (!wasRequired.has(name) && isRequired.has(name)) {
					narrow("field_made_required", inner, `${inner} is now required.`);
				} else if (wasRequired.has(name) && !isRequired.has(name)) {
					widen("field_made_optional", inner, `${inner} is now optional.`);
				}
				compare(old[name], next[name], inner);
			}
		}
		const rest = (schema: JsonRecord): unknown =>
			schema["additionalProperties"] ?? true;
		const oldRest = rest(a);
		const newRest = rest(b);
		if (newRest === false && oldRest !== false) {
			narrow("limit_tightened", at, `${at} no longer takes other fields.`);
		} else if (isRecord(oldRest) && isRecord(newRest)) {
			compare(oldRest, newRest, `${at}.*`);
		} else if (isRecord(newRest) && oldRest === true) {
			narrow("type_changed", `${at}.*`, `Other fields of ${at} are limited.`);
		} else if (isRecord(oldRest) && newRest === true) {
			widen(
				"type_changed",
				`${at}.*`,
				`Other fields of ${at} are not limited.`,
			);
		}
	};

	const compareSingle = (a: JsonRecord, b: JsonRecord, at: string): void => {
		const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
		for (const key of [...keys].toSorted(compareText)) {
			if (
				!(KNOWN.has(key) || isAnnotation(key) || key === "x-open-enum") &&
				canonical(a[key], oldDefinitions) !== canonical(b[key], newDefinitions)
			) {
				cannot(at, `"${key}"`);
			}
		}
		const oldType = typeOf(a);
		const newType = typeOf(b);
		if (oldType !== newType) {
			const message = `The type of ${at} changed from ${oldType ?? "any"} to ${newType ?? "any"}.`;
			if (oldType === "integer" && newType === "number") {
				widen("type_changed", at, message);
			} else if (oldType === "number" && newType === "integer") {
				narrow("type_changed", at, message);
			} else if (oldType === undefined) {
				narrow("type_changed", at, message);
			} else if (newType === undefined) {
				widen("type_changed", at, message);
			} else {
				reporter.add("type_changed", at, message);
			}
			return;
		}
		compareEnums(a, b, at);
		if (!(valuesOf(a) || valuesOf(b))) {
			compareLimits(a, b, at);
		}
		if (oldType === "object") {
			compareObjects(a, b, at);
		}
		if (oldType === "array") {
			compare(a["items"] ?? true, b["items"] ?? true, `${at}[]`);
		}
	};

	const compareVariants = (
		old: readonly JsonRecord[],
		next: readonly JsonRecord[],
		at: string,
	): void => {
		const [first] = old;
		const [second] = next;
		if (old.length === 1 && next.length === 1 && first && second) {
			compareSingle(first, second, at);
			return;
		}
		// Shapes that are the same on both sides need no judgement.
		const left = [...old];
		const right = next.filter((schema) => {
			const text = canonical(schema, newDefinitions);
			const index = left.findIndex(
				(other) => canonical(other, oldDefinitions) === text,
			);
			if (index >= 0) {
				left.splice(index, 1);
			}
			return index < 0;
		});
		const oldKeys = left.map((schema) => keyOf(schema, oldDefinitions));
		const newKeys = right.map((schema) => keyOf(schema, newDefinitions));
		for (const [index, schema] of left.entries()) {
			const key = oldKeys[index] ?? "";
			const matches = right.filter((_other, at_) => newKeys[at_] === key);
			const [match] = matches;
			if (!match) {
				narrow("variant_removed", at, `${at} lost one of its shapes.`);
			} else if (
				matches.length === 1 &&
				oldKeys.indexOf(key) === oldKeys.lastIndexOf(key)
			) {
				compareSingle(schema, match, at);
			} else {
				cannot(at, "the alternatives");
				return;
			}
		}
		if (newKeys.some((key) => !oldKeys.includes(key))) {
			widen("variant_added", at, `${at} has a new shape.`);
		}
	};

	function compare(a: unknown, b: unknown, at: string): void {
		const oldSide: Side = { definitions: oldDefinitions, schema: a };
		const newSide: Side = { definitions: newDefinitions, schema: b };
		const oldText = canonical(
			oldSide.schema,
			oldSide.definitions,
			[],
			withDefaults,
		);
		const newText = canonical(
			newSide.schema,
			newSide.definitions,
			[],
			withDefaults,
		);
		if (oldText === newText) {
			return;
		}
		const key = `${oldText} ${newText}`;
		if (open.has(key)) {
			return;
		}
		open.add(key);
		if (
			withDefaults &&
			defaultOf(a, oldDefinitions) !== defaultOf(b, newDefinitions)
		) {
			reporter.add(
				"default_changed",
				at,
				`The value that ${at} has when it is left out changed.`,
				"warning",
			);
		}
		const old = toShape(a, oldDefinitions);
		const next = toShape(b, newDefinitions);
		if (old.unreadable || next.unreadable) {
			cannot(at, "the combined rules");
		} else {
			if (old.nullable && !next.nullable) {
				narrow("field_no_longer_nullable", at, `${at} may no longer be null.`);
			} else if (!old.nullable && next.nullable) {
				widen("field_made_nullable", at, `${at} may now be null.`);
			}
			compareVariants(old.variants, next.variants, at);
		}
		open.delete(key);
	}

	return (location) => {
		compare(before, after, location);
	};
};

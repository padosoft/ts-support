// Finds the fields of a value that its JSON Schema does not name. The server
// refuses them and the webhook receiver drops them, with this one walk.

import { CONVERTS, type JsonSchema } from "./json-schema";

/**
 * How `anyOf` and `oneOf` are read. `best` judges the value by one branch: the
 * one its `const` fields name, or else the one that knows it best. `any` keeps a
 * field that any branch knows, `if`, `then` and `else` included, and reads
 * `patternProperties` by their patterns instead of taking them as open.
 */
/**
 * How a union is read. `best`, for requests: only the branches the value fits
 * declare fields. `any`, for events: every branch does, as in the PHP package.
 */
export type UnionRule = "any" | "best";

export interface UnknownFieldsOptions {
	/** How deep the value is followed. */
	readonly maxDepth: number;
	/**
	 * Stop once this many unknown fields are found. Left out, all are found,
	 * which dropping them needs.
	 */
	readonly maxUnknown?: number;
	/** Work allowed, in values and fields looked at. */
	readonly maxWork?: number;
	/** The values arrived as text, as those of a query do. */
	readonly text?: boolean;
	readonly unions: UnionRule;
}

export interface UnknownFields {
	/** False when the work limit was reached: then nothing else here is filled in. */
	readonly complete: boolean;
	/** The names leading to each unknown field. */
	readonly unknown: readonly (readonly string[])[];
	/** The value without the fields in `unknown`. */
	readonly value: unknown;
}

/**
 * Stops a body and a schema that multiply each other. The costly body is a
 * long list of small objects under a union of many branches that all have to be
 * compared with each of them.
 */
export const DEFAULT_MAX_WORK = 15_000_000;

// The JSON types, as bits.
const OBJECT = 1;
const ARRAY = 2;
const STRING = 4;
const NUMBER = 8;
const INTEGER = 16;
const BOOLEAN = 32;
const NULL = 64;
const ANY_TYPE = 127;
const TYPES: ReadonlyMap<unknown, number> = new Map([
	["object", OBJECT],
	["array", ARRAY],
	["string", STRING],
	["number", NUMBER | INTEGER],
	["integer", INTEGER],
	["boolean", BOOLEAN],
	["null", NULL],
]);

/** The values of `const` or `enum`, so that looking one up costs the same. */
interface Allowed {
	/** As a query would send them. */
	readonly texts: ReadonlySet<string>;
	readonly values: ReadonlySet<unknown>;
	/** Objects and lists, as JSON. */
	readonly written: ReadonlySet<string>;
}

/** One schema, read once. */
interface Node {
	/** `additionalProperties`, when it is `true` or a schema. */
	readonly additional: unknown;
	readonly allowed: Allowed | undefined;
	/** Takes values its other words do not describe. */
	readonly converts: boolean;
	/** `propertyNames`, under `best`. */
	readonly names: unknown;
	/** Name schemas of those joined with this one, which allow names too. */
	readonly beside: readonly unknown[];
	/** What must hold together with this schema: `$ref` and `allOf`. */
	readonly joined: readonly unknown[];
	/** `oneOf`, `anyOf`: one branch of each has to hold. */
	readonly unions: readonly (readonly unknown[])[];
	/** `if`, `then` and `else`. */
	readonly conditional: readonly unknown[];
	readonly items: unknown;
	/** `minItems` and `maxItems`, which tell tuples apart. */
	readonly length: readonly [number, number];
	readonly mask: number;
	readonly patterns: readonly (readonly [RegExp, unknown])[];
	readonly prefixItems: readonly unknown[];
	/** Those with a fixed value come first, to rule a branch out early. */
	readonly fields: readonly (readonly [string, unknown])[];
	readonly properties: ReadonlyMap<string, unknown>;
	/** Only `type`, `properties`, `required` and `items` are to be compared. */
	readonly plain: boolean;
	readonly required: readonly string[];
	/** Says something about the fields of an object. */
	readonly shapesObject: boolean;
	readonly shapesList: boolean;
	/** Allows fields it does not name. */
	readonly open: boolean;
}

/** The schemas that declare the fields of a value. Shared between such values. */
interface Shape {
	readonly children: Map<string, readonly unknown[] | undefined>;
	readonly declares: boolean;
	readonly nodes: readonly Node[];
	readonly open: boolean;
}

interface Declared {
	/** A branch that fits takes anything. */
	everything: boolean;
	readonly nodes: Set<Node>;
}

interface Found {
	readonly count: number;
	/** The fields that are unknown, or have unknown ones inside, in their order. */
	readonly entries: readonly (readonly [string, Found | undefined])[];
}

const NOTHING: Found = { count: 0, entries: [] };

class WorkLimitError extends Error {}

const isRecord = (value: unknown): value is JsonSchema =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const toPattern = (pattern: string): RegExp => {
	try {
		return new RegExp(pattern, "u");
	} catch {
		// Valid without the `u` flag only, such as with a needless escape.
		return new RegExp(pattern);
	}
};

const toAllowed = (list: readonly unknown[]): Allowed => {
	const nested = (value: unknown): boolean =>
		typeof value === "object" && value !== null;
	return {
		texts: new Set(list.map(String)),
		values: new Set(list.filter((value) => !nested(value))),
		written: new Set(list.filter(nested).map((value) => JSON.stringify(value))),
	};
};

const bitOf = (value: unknown): number => {
	if (value === null) {
		return NULL;
	}
	if (Array.isArray(value)) {
		return ARRAY;
	}
	if (typeof value === "string") {
		return STRING;
	}
	if (typeof value === "number") {
		return Number.isInteger(value) ? NUMBER | INTEGER : NUMBER;
	}
	return typeof value === "boolean" ? BOOLEAN : OBJECT;
};

/** The types a text can be read as. */
const textBits = (text: string): number => {
	const number = text.trim() === "" ? Number.NaN : Number(text);
	return (
		STRING |
		(Number.isFinite(number) ? NUMBER : 0) |
		(Number.isInteger(number) ? INTEGER : 0) |
		(text === "true" || text === "false" ? BOOLEAN : 0)
	);
};

/** The value without what was found, copying only what changes. */
const remove = (value: unknown, { entries }: Found): unknown => {
	if (entries.length === 0 || typeof value !== "object" || value === null) {
		return value;
	}
	const found = new Map(entries);
	const inside = (name: string, child: unknown): unknown => {
		const inner = found.get(name);
		return inner ? remove(child, inner) : child;
	};

	if (Array.isArray(value)) {
		return value.map((item, index) => inside(String(index), item));
	}

	return Object.fromEntries(
		Object.entries(value).flatMap(([name, child]) =>
			found.has(name) && !found.get(name) ? [] : [[name, inside(name, child)]],
		),
	);
};

/**
 * Walks a value next to its schema. A field is unknown when no schema that
 * applies to its object declares it. Under rule `best`, a branch of a union
 * applies when the value fits it: its types, required fields, constants, enums
 * and allowed names, at every level. A part that converts its input fits any
 * value there. When no branch fits, all of them apply.
 *
 * @param schema - JSON Schema with local references.
 * @param value - The value as sent, parsed from JSON.
 */
export const walkUnknownFields = (
	schema: JsonSchema,
	value: unknown,
	{
		maxDepth,
		maxUnknown = Number.POSITIVE_INFINITY,
		maxWork = DEFAULT_MAX_WORK,
		text = false,
		unions,
	}: UnknownFieldsOptions,
): UnknownFields => {
	const fitting = unions === "best";
	let work = 0;
	const spend = (units: number): void => {
		work += units;
		if (work > maxWork) {
			throw new WorkLimitError();
		}
	};

	const resolveReference = (reference: unknown): unknown => {
		if (typeof reference !== "string" || !reference.startsWith("#")) {
			return undefined;
		}
		return reference
			.split("/")
			.slice(1)
			.map((part) => part.replaceAll("~1", "/").replaceAll("~0", "~"))
			.reduce<unknown>(
				(target, part) =>
					(isRecord(target) || Array.isArray(target)) &&
					Object.hasOwn(target, part)
						? Reflect.get(target, part)
						: undefined,
				schema,
			);
	};

	const nodes = new Map<JsonSchema, Node>();
	// Schemas written alike mean the same, so that branches which repeat one
	// compare the value with it once.
	const alike = new Map<string, Node>();
	const read = (current: JsonSchema): Node => {
		let node = nodes.get(current);
		if (node) {
			return node;
		}
		spend(1);
		const written = JSON.stringify(current);
		node = alike.get(written);
		if (node) {
			nodes.set(current, node);
			return node;
		}
		const {
			$ref,
			additionalProperties,
			allOf,
			anyOf,
			const: only,
			else: otherwise,
			enum: list,
			if: when,
			items,
			maxItems,
			minItems,
			oneOf,
			patternProperties,
			prefixItems,
			properties,
			propertyNames,
			required,
			then,
			type,
			unevaluatedProperties,
		} = current;
		const named = Object.entries(isRecord(properties) ? properties : {});
		const fixed = ([, property]: [string, unknown]): number =>
			isRecord(property) && ("const" in property || "enum" in property) ? 0 : 1;
		const names: readonly unknown[] = Array.isArray(type) ? type : [type];
		const extra = (given: unknown): boolean =>
			given === true || isRecord(given);
		const { "x-beside": beside } = current;
		const keys = fitting ? propertyNames : undefined;
		const oneOfValues: readonly unknown[] | undefined = Object.hasOwn(
			current,
			"const",
		)
			? [only]
			: Array.isArray(list)
				? list
				: undefined;
		spend(oneOfValues?.length ?? 0);
		node = {
			additional: extra(additionalProperties)
				? additionalProperties
				: undefined,
			allowed: oneOfValues && toAllowed(oneOfValues),
			converts: current[CONVERTS] === true,
			names: keys,
			beside: Array.isArray(beside) ? beside : [],
			conditional: [when, then, otherwise].filter((part) => part !== undefined),
			items,
			joined: [
				...($ref === undefined ? [] : [resolveReference($ref)]),
				...(Array.isArray(allOf) ? besideEachOther(allOf) : []),
			],
			length: [
				typeof minItems === "number" ? minItems : 0,
				typeof maxItems === "number" ? maxItems : Number.POSITIVE_INFINITY,
			],
			mask:
				type === undefined
					? ANY_TYPE
					: names.reduce<number>(
							(all, name) => all | (TYPES.get(name) ?? 0),
							0,
						),
			open:
				(extra(additionalProperties) && keys === undefined) ||
				extra(unevaluatedProperties) ||
				(fitting && patternProperties !== undefined),
			patterns: Object.entries(
				isRecord(patternProperties) ? patternProperties : {},
			).map(([source, sub]) => [toPattern(source), sub] as const),
			prefixItems: Array.isArray(prefixItems) ? prefixItems : [],
			fields: named.sort((left, right) => fixed(left) - fixed(right)),
			plain:
				$ref === undefined &&
				allOf === undefined &&
				anyOf === undefined &&
				oneOf === undefined &&
				list === undefined &&
				!Object.hasOwn(current, "const") &&
				patternProperties === undefined &&
				keys === undefined &&
				!extra(additionalProperties),
			properties: new Map(named),
			required: Array.isArray(required)
				? required.filter((name) => typeof name === "string")
				: [],
			shapesList: items !== undefined || prefixItems !== undefined,
			shapesObject:
				properties !== undefined ||
				patternProperties !== undefined ||
				additionalProperties !== undefined,
			unions: [anyOf, oneOf].filter((choices) => Array.isArray(choices)),
		};
		nodes.set(current, node);
		alike.set(written, node);
		return node;
	};

	/** Schemas for the names that a schema and those it is made of declare. */
	const nameSchemas = (part: unknown, seen: Set<unknown>): unknown[] => {
		if (!isRecord(part) || seen.has(part)) {
			return [];
		}
		seen.add(part);
		spend(1);
		const {
			$ref,
			additionalProperties,
			allOf,
			anyOf,
			oneOf,
			properties,
			propertyNames,
		} = part;
		// An open object allows every name.
		const open =
			propertyNames === undefined &&
			(additionalProperties === true || isRecord(additionalProperties));
		return [
			...(open ? [true] : []),
			...(isRecord(properties) ? [{ enum: Object.keys(properties) }] : []),
			...(propertyNames === undefined ? [] : [propertyNames]),
			...[resolveReference($ref), allOf, anyOf, oneOf]
				.flat()
				.flatMap((inner) => nameSchemas(inner, seen)),
		];
	};

	/**
	 * The parts of an `allOf`, where one that limits names also takes those that
	 * the others declare, as a record beside an object does.
	 */
	const besideEachOther = (parts: readonly unknown[]): readonly unknown[] => {
		if (!fitting) {
			return parts;
		}
		return parts.map((part) => {
			if (!isRecord(part) || part["propertyNames"] === undefined) {
				return part;
			}
			const names = parts.flatMap((other) =>
				other === part ? [] : nameSchemas(other, new Set()),
			);
			return names.length > 0 ? { ...part, "x-beside": names } : part;
		});
	};

	const expressions = new Map<string, RegExp>();
	/** Whether a schema for names, as of `propertyNames`, allows one. */
	const allowsName = (schema: unknown, name: string): boolean => {
		if (!fits(schema, name, 0)) {
			return false;
		}
		const { pattern } = Object(schema);
		if (typeof pattern !== "string") {
			return true;
		}
		let expression = expressions.get(pattern);
		if (!expression) {
			expression = toPattern(pattern);
			expressions.set(pattern, expression);
		}
		return expression.test(name);
	};
	const takesName = ({ names }: Node, name: string): boolean =>
		names === undefined || allowsName(names, name);

	const matching = (node: Node, name: string): unknown[] =>
		node.patterns.flatMap(([pattern, sub]) =>
			pattern.test(name) ? [sub] : [],
		);

	/**
	 * Answers already worked out, by value and schema, so that the work grows with
	 * their product. Where neither has anything inside, asking again is as cheap.
	 */
	const answers = new WeakMap<object, Map<Node, boolean>>();
	/** Schemas being compared with one value, for those that lead back to themselves. */
	const comparing = new Map<Node, unknown>();
	let descended = 0;

	const isAllowed = (
		{ texts, values, written }: Allowed,
		current: unknown,
	): boolean => {
		if (text && typeof current === "string") {
			return texts.has(current);
		}
		if (typeof current !== "object" || current === null) {
			return values.has(current);
		}
		if (written.size === 0) {
			return false;
		}
		const json = JSON.stringify(current);
		spend(1 + Math.floor(json.length / 64));
		return written.has(json);
	};

	/** Whether a value meets a schema, leaving aside fields it does not name. */
	const fits = (part: unknown, current: unknown, depth: number): boolean => {
		if (!isRecord(part)) {
			return part !== false;
		}
		const node = read(part);
		spend(1);
		if (depth > maxDepth || node.converts) {
			return true;
		}
		const nested = typeof current === "object" && current !== null;
		// Nothing here leads back, so there is nothing to guard against.
		if (node.plain) {
			return meets(node, current, depth);
		}
		if (nested) {
			descended += 1;
			const known = answers.get(current)?.get(node);
			if (known !== undefined) {
				return known;
			}
		}
		const before = comparing.get(node);
		if (before === current) {
			return true;
		}
		comparing.set(node, current);
		const seen = descended;
		const answer = meets(node, current, depth);
		comparing.set(node, before);

		if (
			nested &&
			(descended > seen || node.unions.length > 0 || node.joined.length > 0)
		) {
			let known = answers.get(current);
			if (!known) {
				known = new Map();
				answers.set(current, known);
			}
			known.set(node, answer);
		}
		return answer;
	};

	const meets = (node: Node, current: unknown, depth: number): boolean => {
		const bits =
			text && typeof current === "string" ? textBits(current) : bitOf(current);
		// One value of a query stands for a list of one.
		const single = text && typeof current === "string" && node.mask === ARRAY;
		if (!(node.mask & bits) && !single) {
			return false;
		}
		if (node.allowed && !isAllowed(node.allowed, current)) {
			return false;
		}
		if (!node.plain) {
			const holds = (part: unknown): boolean => fits(part, current, depth);
			if (
				!node.joined.every(holds) ||
				!node.unions.every((choices) => choices.some(holds))
			) {
				return false;
			}
		}
		if (single) {
			return fits(node.items, current, depth);
		}
		if (Array.isArray(current)) {
			const [least, most] = node.length;
			if (current.length < least || current.length > most) {
				return false;
			}
			return (
				!node.shapesList ||
				current.every((item, index) => {
					spend(1);
					const part =
						index < node.prefixItems.length
							? node.prefixItems[index]
							: node.items;
					return part === undefined || fits(part, item, depth + 1);
				})
			);
		}
		if (!isRecord(current)) {
			return true;
		}
		for (const name of node.required) {
			spend(1);
			if (!Object.hasOwn(current, name)) {
				return false;
			}
		}
		for (const [name, property] of node.fields) {
			spend(1);
			if (
				Object.hasOwn(current, name) &&
				!fits(property, current[name], depth + 1)
			) {
				return false;
			}
		}
		if (
			node.names !== undefined &&
			!Object.keys(current).every((name) => {
				spend(1);
				return (
					takesName(node, name) ||
					node.beside.some((schema) => allowsName(schema, name))
				);
			})
		) {
			return false;
		}
		if (node.additional === undefined && node.patterns.length === 0) {
			return true;
		}
		return Object.entries(current).every(([name, child]) => {
			spend(1);
			if (node.properties.has(name)) {
				return true;
			}
			// A name that only a schema beside it declares is that one's to judge.
			if (!takesName(node, name)) {
				return true;
			}
			const found = matching(node, name);
			const parts = found.length > 0 ? found : [node.additional];
			return parts.every(
				(part) => part === undefined || fits(part, child, depth + 1),
			);
		});
	};

	/** Says nothing about what is inside, so it takes anything of its types. */
	const silent = (node: Node, list: boolean): boolean =>
		!(list ? node.shapesList : node.shapesObject) &&
		node.unions.length === 0 &&
		node.joined.every((part) => !isRecord(part) || silent(read(part), list));

	/** Collects the schemas that declare what is inside a value. */
	const declare = (
		part: unknown,
		current: object,
		depth: number,
		found: Declared,
		taken: Set<Node>,
	): void => {
		if (!isRecord(part)) {
			return;
		}
		const node = read(part);
		if (taken.has(node)) {
			return;
		}
		taken.add(node);
		spend(1);
		found.nodes.add(node);
		for (const joined of node.joined) {
			declare(joined, current, depth, found, taken);
		}
		for (const choices of node.unions) {
			const meeting = fitting
				? choices.filter((choice) => fits(choice, current, depth))
				: choices;
			for (const choice of meeting.length > 0 ? meeting : choices) {
				branch(choice, current, depth, found, taken);
			}
		}
		if (!fitting) {
			for (const part of node.conditional) {
				declare(part, current, depth, found, taken);
			}
		}
	};

	/** One of several schemas of which any may be the one meant. */
	const branch = (
		part: unknown,
		current: object,
		depth: number,
		found: Declared,
		taken: Set<Node>,
	): void => {
		if (fitting) {
			const list = Array.isArray(current);
			const node = isRecord(part) ? read(part) : undefined;
			if (
				part === true ||
				(node && node.mask & (list ? ARRAY : OBJECT) && silent(node, list))
			) {
				found.everything = true;
				return;
			}
		}
		declare(part, current, depth, found, taken);
	};

	interface Shapes {
		readonly next: Map<Node, Shapes>;
		shape?: Shape;
	}
	const shapes: Shapes = { next: new Map() };
	const shapeOf = (found: ReadonlySet<Node>): Shape => {
		let at = shapes;
		for (const node of found) {
			let next = at.next.get(node);
			if (!next) {
				next = { next: new Map() };
				at.next.set(node, next);
			}
			at = next;
		}
		let { shape } = at;
		if (!shape) {
			const list = [...found];
			shape = {
				children: new Map(),
				declares: list.some(
					({ additional, names, patterns, properties, shapesObject }) =>
						shapesObject &&
						(additional === undefined ||
							names !== undefined ||
							properties.size > 0 ||
							patterns.length > 0),
				),
				nodes: list,
				open: list.some(({ open }) => open),
			};
			at.shape = shape;
		}
		return shape;
	};

	/** The schemas of the value of one field, or `undefined` for an unknown one. */
	const fieldParts = (
		shape: Shape,
		name: string,
	): readonly unknown[] | undefined => {
		if (shape.children.has(name)) {
			return shape.children.get(name);
		}
		let parts: unknown[] | undefined;
		let others: unknown[] = [];
		for (const node of shape.nodes) {
			const own = node.properties.has(name)
				? [node.properties.get(name)]
				: fitting || node.patterns.length > 0
					? matching(node, name)
					: [];
			if (own.length > 0) {
				parts = [...(parts ?? []), ...own];
			} else if (node.additional !== undefined) {
				if (node.names === undefined) {
					others.push(node.additional);
				} else if (takesName(node, name)) {
					// A record declares the names its keys allow.
					parts = [...(parts ?? []), node.additional];
				}
			}
		}
		// Under `best`, a branch that allows other names has its say about this one.
		if (fitting) {
			others = parts ? [...parts, ...others] : others;
			parts = parts || shape.open || !shape.declares ? others : undefined;
		} else {
			parts ??= shape.open || !shape.declares ? others : undefined;
		}
		shape.children.set(name, parts);
		return parts;
	};

	const itemParts = (shape: Shape, index: number): readonly unknown[] =>
		shape.nodes.flatMap(({ items, prefixItems }) => {
			const part = index < prefixItems.length ? prefixItems[index] : items;
			return part === undefined ? [] : [part];
		});

	const walk = (
		parts: readonly unknown[],
		current: object,
		depth: number,
		limit: number,
	): Found => {
		if (depth > maxDepth) {
			return NOTHING;
		}
		const found: Declared = { everything: false, nodes: new Set() };
		const taken = new Set<Node>();
		for (const part of parts) {
			// Several schemas for one field come from several branches.
			(parts.length > 1 ? branch : declare)(part, current, depth, found, taken);
		}
		if (found.everything) {
			return NOTHING;
		}
		const shape = shapeOf(found.nodes);
		let entries: (readonly [string, Found | undefined])[] | undefined;
		let count = 0;
		const enter = (
			name: string,
			child: unknown,
			under: readonly unknown[],
		): void => {
			if (typeof child === "object" && child !== null && under.length > 0) {
				const inner = walk(under, child, depth + 1, limit - count);
				if (inner.count > 0) {
					entries ??= [];
					entries.push([name, inner]);
					count += inner.count;
				}
			}
		};

		spend(1);
		if (Array.isArray(current)) {
			const lists = shape.nodes.filter(({ shapesList }) => shapesList);
			const fixed = lists.every(({ prefixItems }) => prefixItems.length === 0);
			const every = fixed ? itemParts(shape, 0) : undefined;
			for (let index = 0; index < current.length && count < limit; index += 1) {
				spend(1);
				enter(String(index), current[index], every ?? itemParts(shape, index));
			}
		} else {
			// `for in` over parsed JSON gives its own names, without making a list.
			for (const name in current) {
				if (count >= limit) {
					break;
				}
				if (!Object.hasOwn(current, name)) {
					continue;
				}
				spend(1);
				const under = fieldParts(shape, name);
				if (under) {
					enter(name, Reflect.get(current, name), under);
				} else {
					entries ??= [];
					entries.push([name, undefined]);
					count += 1;
				}
			}
		}
		return entries ? { count, entries } : NOTHING;
	};

	try {
		const found =
			typeof value === "object" && value !== null
				? walk([schema], value, 0, maxUnknown)
				: NOTHING;
		const unknown: string[][] = [];
		const list = ({ entries }: Found, path: readonly string[]): void => {
			for (const [name, inner] of entries) {
				if (unknown.length >= maxUnknown) {
					return;
				}
				if (inner) {
					list(inner, [...path, name]);
				} else {
					unknown.push([...path, name]);
				}
			}
		};
		list(found, []);

		return { complete: true, unknown, value: remove(value, found) };
	} catch (error) {
		if (!(error instanceof WorkLimitError)) {
			throw error;
		}
		return { complete: false, unknown: [], value };
	}
};

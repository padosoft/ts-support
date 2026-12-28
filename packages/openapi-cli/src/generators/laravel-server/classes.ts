import type { Severity } from "../../findings";
import { isRecord, type JsonRecord, toList, toRecord } from "../../json";
import { splitNullable, typesOf } from "./json-schema";
import { camel, createNameSet, identifier, isReserved, studly } from "./names";
import { createImports, paramDoc, phpClass, phpString } from "./php";
import type { Registry } from "./registry";

/** Who reads the value: shared classes and answers keep open enums as objects. */
export type Side = "request" | "response" | "shared";

/** The PHP type of one value. Classes are full names, which hold a backslash. */
export interface FieldType {
	readonly list?: {
		readonly attribute: "ListOf" | "MapOf";
		readonly item: string;
		readonly nullableItem: boolean;
		/** The whole type of an item that needs a shape of its own. */
		readonly of?: FieldType;
	};
	readonly native: string;
	readonly nullable: boolean;
	/** Set on a `mixed` value that is a JSON object whenever it is a PHP array. */
	readonly object?: true;
}

/** Where a class made from a schema inside another one belongs. */
export interface TypeSite {
	readonly name: string;
	readonly namespace: string;
	readonly side: Side;
}

/** One promoted property of a data class. */
export interface Field {
	readonly name: string;
	readonly optional: boolean;
	readonly type: FieldType;
	/** Name on the wire. */
	readonly wire: string;
}

/** The data classes and open enums made so far. */
export interface Classes {
	/** Writes a data class from the fields, and returns its full name. */
	readonly dataClass: (
		namespace: string,
		name: string,
		fields: readonly Field[],
	) => string;
	/** PHP files by full class name. */
	readonly files: () => readonly (readonly [name: string, content: string])[];
	/** The fields of a data class made by {@link Classes.typeOf}. */
	readonly fieldsOf: (name: string) => readonly Field[] | undefined;
	readonly toFields: (schema: JsonRecord, site: TypeSite) => readonly Field[];
	readonly typeOf: (schema: unknown, site: TypeSite) => FieldType;
}

export type Report = (
	code: string,
	message: string,
	fix: string,
	about?: { readonly endpoint?: string; readonly severity?: Severity },
) => void;

const DATA = "Padosoft\\OpenApi\\Data";
const MISSING = `${DATA}\\Missing`;
const MIXED: FieldType = { native: "mixed", nullable: false };
const SCALARS: Readonly<Record<string, string>> = {
	boolean: "bool",
	integer: "int",
	number: "float",
	string: "string",
};

/** A native type as this file writes it. */
export const typeName = (
	native: string,
	use: (name: string) => string,
): string =>
	native === "stdClass" || native.includes("\\") ? use(native) : native;

/** True when the value alone does not say where an empty array is an object. */
export const needsShape = ({ list, object }: FieldType): boolean =>
	object === true || list?.of !== undefined;

/** The PHP that tells the serializer what the arrays of a value stand for. */
export const shapeOf = (
	{ list, object }: FieldType,
	use: (name: string) => string,
): string | undefined => {
	if (object) {
		return `new ${use(`${DATA}\\AsObject`)}()`;
	}
	if (!list) {
		return undefined;
	}
	const { attribute, item, of } = list;
	const inner =
		(of && shapeOf(of, use)) ??
		(item.includes("\\") ? `${use(item)}::class` : phpString(item));
	return `new ${use(`${DATA}\\${attribute}`)}(${inner})`;
};

/** The type in a doc comment, when the PHP type says less than it should. */
export const docType = (
	{ list, nullable }: FieldType,
	use: (name: string) => string,
	optional = false,
): string | undefined => {
	if (!list) {
		return undefined;
	}
	const plain = `${list.nullableItem ? "?" : ""}${typeName(list.item, use)}`;
	const item: string = (list.of && docType(list.of, use)) ?? plain;
	const shape =
		list.attribute === "ListOf" ? `list<${item}>` : `array<string, ${item}>`;
	return `${shape}${optional ? `|${use(MISSING)}` : ""}${nullable ? "|null" : ""}`;
};

/** The declared type of a parameter. `mixed` already holds `null` and `Missing`. */
export const declaredType = (
	{ native, nullable }: FieldType,
	use: (name: string) => string,
	optional = false,
): string => {
	if (native === "mixed") {
		return "mixed";
	}
	const name = typeName(native, use);
	if (optional) {
		return `${name}|${use(MISSING)}${nullable ? "|null" : ""}`;
	}
	return `${nullable ? "?" : ""}${name}`;
};

const writeDataClass = (
	namespace: string,
	name: string,
	fields: readonly Field[],
): string => {
	const imports = createImports(namespace, name);
	const data = imports.use(`${DATA}\\Data`);
	const docs: [string, string][] = [];
	const lines = fields.map(({ name: property, optional, type, wire }) => {
		const attributes: string[] = [];
		if (wire !== property) {
			attributes.push(`#[${imports.use(`${DATA}\\Wire`)}(${phpString(wire)})]`);
		}
		const shape = shapeOf(type, imports.use);
		if (shape) {
			// An attribute argument that is the whole attribute loses its `new`.
			const attribute = shape.slice("new ".length);
			attributes.push(`#[${attribute.replace(/\(\)$/u, "")}]`);
		}
		const doc = docType(type, imports.use, optional);
		if (doc) {
			docs.push([doc, property]);
		}
		const declared = declaredType(type, imports.use, optional);
		const fallback = optional ? ` = ${imports.use(MISSING)}::Value` : "";
		return `${attributes.map((attribute) => `        ${attribute}\n`).join("")}        public ${declared} $${property}${fallback},\n`;
	});
	const body =
		lines.length === 0
			? "{}\n"
			: `\n{\n${paramDoc(docs)}    public function __construct(\n${lines.join("")}    ) {}\n}\n`;
	return phpClass(
		namespace,
		imports,
		`final readonly class ${name} implements ${data}${lines.length === 0 ? " " : ""}${body}`,
	);
};

const constantName = (value: string): string => {
	const name = value
		.replaceAll(/([a-z0-9])([A-Z])/gu, "$1_$2")
		.split(/[^A-Za-z0-9]+/u)
		.filter(Boolean)
		.join("_")
		.toUpperCase();
	if (!name) {
		return "EMPTY";
	}
	return name === "CLASS" || /^\d/u.test(name) ? `VALUE_${name}` : name;
};

const writeOpenEnum = (
	namespace: string,
	name: string,
	values: readonly string[],
): string => {
	const imports = createImports(namespace, name);
	const base = imports.use(`${DATA}\\OpenEnum`);
	const names = createNameSet();
	const constants = values.map((value) => ({
		name: names.take(constantName(value)),
		value,
	}));
	const declarations = constants
		.map(
			(constant) =>
				`    public const ${constant.name} = ${phpString(constant.value)};\n\n`,
		)
		.join("");
	const known = constants
		.map((constant) => `self::${constant.name}`)
		.join(", ");
	return phpClass(
		namespace,
		imports,
		`final readonly class ${name} extends ${base}
{
${declarations}    public static function known(): array
    {
        return [${known}];
    }
}
`,
	);
};

/** Required parameters come first in PHP, so optional ones are moved to the end. */
const requiredFirst = (fields: readonly Field[]): readonly Field[] => [
	...fields.filter(({ optional }) => !optional),
	...fields.filter(({ optional }) => optional),
];

export const createClasses = (
	registry: Registry,
	shared: string,
	report: Report,
): Classes => {
	const made = new Map<
		string,
		{
			content: string;
			fields?: readonly Field[];
			readonly name: string;
			readonly signature: string;
		}
	>();

	/** The full name for a class of this content, and whether it must be written. */
	const claim = (
		namespace: string,
		wanted: string,
		signature: string,
	): {
		readonly fresh: boolean;
		readonly name: string;
		readonly short: string;
	} => {
		const base = isReserved(wanted) ? `${wanted}Type` : wanted;
		for (let number = 1; ; number += 1) {
			const short = number === 1 ? base : `${base}${number}`;
			const name = `${namespace}\\${short}`;
			const known = made.get(name.toLowerCase());
			if (!known) {
				if (number > 1) {
					report(
						"name_clash",
						`Two different classes are called ${namespace}\\${base}.`,
						"Rename one of the fields or schemas that give this name.",
					);
				}
				made.set(name.toLowerCase(), { content: "", name, signature });
				return { fresh: true, name, short };
			}
			if (known.signature === signature) {
				return { fresh: false, name: known.name, short };
			}
		}
	};

	const fill = (name: string, content: string, fields?: readonly Field[]) => {
		const entry = made.get(name.toLowerCase());
		if (entry) {
			entry.content = content;
			if (fields) {
				entry.fields = fields;
			}
		}
	};

	const openEnum = (
		schema: JsonRecord,
		original: JsonRecord,
		site: TypeSite,
	): string => {
		const named = registry.nameOf(schema) ?? registry.nameOf(original);
		const values = [...new Set(toList(schema["x-open-enum"]))].filter(
			(value): value is string => typeof value === "string",
		);
		const namespace = named ? shared : site.namespace;
		const { fresh, name, short } = claim(
			namespace,
			named ?? site.name,
			JSON.stringify(["enum", values]),
		);
		if (fresh) {
			fill(name, writeOpenEnum(namespace, short, values));
		}
		return name;
	};

	const scalarOf = (schema: JsonRecord): string | undefined => {
		const types = typesOf(schema);
		if (types.length === 0) {
			const values = Array.isArray(schema["enum"])
				? schema["enum"]
				: "const" in schema
					? [schema["const"]]
					: [];
			const found = new Set(values.map((value) => typeof value));
			const [only] = found;
			if (found.size !== 1) {
				return undefined;
			}
			return only === "string"
				? "string"
				: only === "boolean"
					? "bool"
					: undefined;
		}
		if (types.every((type) => type === "integer" || type === "number")) {
			return types.includes("number") ? "float" : "int";
		}
		const [only] = types;
		return types.length === 1 && only ? SCALARS[only] : undefined;
	};

	const collection = (
		attribute: "ListOf" | "MapOf",
		items: unknown,
		site: TypeSite,
	): FieldType => {
		const item = typeOf(items, { ...site, name: `${site.name}Item` });
		return {
			list: {
				attribute,
				item: item.native,
				nullableItem: item.nullable && item.native !== "mixed",
				...(item.list || item.object ? { of: item } : undefined),
			},
			native: "array",
			nullable: false,
		};
	};

	/** Whether a PHP array of one of several types can only be a JSON object. */
	const mixedOf = (parts: readonly JsonRecord[]): FieldType => {
		const kinds = new Set<string>();
		const seen = new Set<string>();
		const visit = (part: JsonRecord): void => {
			const reference = part["$ref"];
			if (typeof reference === "string") {
				const found = seen.has(reference) ? undefined : registry.get(reference);
				seen.add(reference);
				if (found) {
					visit(toRecord(found.schema));
				}
				return;
			}
			for (const type of typesOf(part)) {
				kinds.add(type);
			}
			if (part["properties"] !== undefined) {
				kinds.add("object");
			}
			for (const inner of toList(
				part["anyOf"] ?? part["oneOf"] ?? part["allOf"],
			)) {
				visit(toRecord(inner));
			}
		};
		for (const part of parts) {
			visit(part);
		}
		return kinds.has("object") && !kinds.has("array")
			? { ...MIXED, object: true }
			: MIXED;
	};

	const objectType = (schema: JsonRecord, site: TypeSite): FieldType => {
		const { additionalProperties: extra, patternProperties } = schema;
		if (patternProperties !== undefined) {
			return { native: "stdClass", nullable: false };
		}
		if (schema["properties"] !== undefined) {
			// A class would drop the fields that the schema does not name.
			if (extra !== undefined && extra !== false) {
				return { native: "stdClass", nullable: false };
			}
			const { fresh, name, short } = claim(
				site.namespace,
				site.name,
				JSON.stringify(["class", site.side === "request", schema]),
			);
			if (fresh) {
				const fields = toFields(schema, { ...site, name: short });
				fill(name, writeDataClass(site.namespace, short, fields), fields);
			}
			return { native: name, nullable: false };
		}
		return isRecord(extra) && Object.keys(extra).length > 0
			? collection("MapOf", extra, site)
			: { native: "stdClass", nullable: false };
	};

	const plainType = (
		schema: JsonRecord,
		original: JsonRecord,
		site: TypeSite,
	): FieldType => {
		const reference = schema["$ref"];
		if (typeof reference === "string") {
			const found = registry.get(reference);
			return found
				? typeOf(found.schema, {
						name: found.name,
						namespace: shared,
						side: "shared",
					})
				: MIXED;
		}
		const options = toList(schema["anyOf"] ?? schema["oneOf"]).map(toRecord);
		if (schema["allOf"] !== undefined) {
			return mixedOf([schema]);
		}
		if (options.length > 0 && typesOf(schema).length === 0) {
			const found = new Set(options.map(scalarOf));
			const [only] = found;
			return found.size === 1 && only
				? { native: only, nullable: false }
				: mixedOf(options);
		}
		const scalar = scalarOf(schema);
		if (scalar) {
			const open = scalar === "string" && Array.isArray(schema["x-open-enum"]);
			return {
				native:
					open && site.side !== "request"
						? openEnum(schema, original, site)
						: scalar,
				nullable: false,
			};
		}
		const types = typesOf(schema);
		if (types.length === 1 && types[0] === "array") {
			const items =
				schema["prefixItems"] === undefined ? schema["items"] : undefined;
			return collection("ListOf", items, site);
		}
		const isObject =
			types.length === 1
				? types[0] === "object"
				: types.length === 0 && schema["properties"] !== undefined;
		return isObject ? objectType(schema, site) : mixedOf([schema]);
	};

	const typeOf = (value: unknown, site: TypeSite): FieldType => {
		const original = toRecord(value);
		const { nullable, schema } = splitNullable(original);
		const type = plainType(schema, original, site);
		return nullable && type.native !== "mixed"
			? { ...type, nullable: true }
			: type;
	};

	const toFields = (schema: JsonRecord, site: TypeSite): readonly Field[] => {
		const required = new Set(toList(schema["required"]));
		const used = new Set<string>();
		const fields = Object.entries(toRecord(schema["properties"])).map(
			([wire, property]): Field => {
				let name = identifier(camel(wire), "");
				if (!name || name === "this") {
					report(
						"reserved_name",
						`The field "${wire}" of ${site.namespace}\\${site.name} has no PHP name.`,
						"Give the field a name with letters or digits, other than `this`.",
					);
					name = "field";
				}
				if (used.has(name)) {
					report(
						"name_clash",
						`Two fields of ${site.namespace}\\${site.name} become $${name} in PHP.`,
						"Rename one of the two fields.",
					);
					for (let number = 2; used.has(name); number += 1) {
						name = `${name}${number}`;
					}
				}
				used.add(name);
				return {
					name,
					optional: !required.has(wire),
					type: typeOf(property, {
						...site,
						name: `${site.name}${studly(name)}`,
					}),
					wire,
				};
			},
		);
		return requiredFirst(fields);
	};

	return {
		dataClass: (namespace, wanted, fields) => {
			const { fresh, name, short } = claim(
				namespace,
				wanted,
				JSON.stringify(["fields", fields]),
			);
			if (fresh) {
				const ordered = requiredFirst(fields);
				fill(name, writeDataClass(namespace, short, ordered), ordered);
			}
			return name;
		},
		fieldsOf: (name) => made.get(name.toLowerCase())?.fields,
		files: () => [...made.values()].map(({ content, name }) => [name, content]),
		toFields,
		typeOf,
	};
};

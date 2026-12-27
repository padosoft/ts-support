import {
	type Classes,
	type FieldType,
	typeName,
} from "../laravel-server/classes";
import type { Imports } from "../laravel-server/php";

export const RUNTIME = "Padosoft\\OpenApi\\Client";

/** What turns a decoded JSON value into one PHP type. */
export interface Decoder {
	/** The expression, for the value in the variable given. */
	readonly expression: string;
	/** The type a closure that returns the expression declares. */
	readonly native: string;
	/** The type in a doc comment. */
	readonly doc: string;
}

const SCALARS = new Set(["bool", "float", "int", "string"]);

const closure = (decoder: Decoder, variable: string): string =>
	`static fn (mixed ${variable}): ${decoder.native} => ${decoder.expression}`;

const single = (
	native: string,
	value: string,
	classes: Classes,
	imports: Imports,
): Decoder => {
	if (native === "mixed") {
		return { doc: "mixed", expression: value, native: "mixed" };
	}
	const decode = imports.use(`${RUNTIME}\\Decode`);
	const name = typeName(native, imports.use);
	if (SCALARS.has(native)) {
		return {
			doc: name,
			expression: `${decode}::${native}(${value})`,
			native: name,
		};
	}
	if (native === "stdClass") {
		return {
			doc: name,
			expression: `${decode}::record(${value})`,
			native: name,
		};
	}
	// A class with fields is a data class; the other classes are open enums.
	const method = classes.fieldsOf(native) ? "object" : "enum";
	return {
		doc: name,
		expression: `${decode}::${method}(${name}::class, ${value})`,
		native: name,
	};
};

const nullable = (
	inner: Decoder,
	value: string,
	depth: number,
	imports: Imports,
): Decoder => ({
	doc: `${inner.doc}|null`,
	expression: `${imports.use(`${RUNTIME}\\Decode`)}::nullable(${value}, ${closure(
		{
			...inner,
			expression: inner.expression.replaceAll("\0", `$value${depth}`),
		},
		`$value${depth}`,
	)})`,
	native: inner.native === "mixed" ? "mixed" : `?${inner.native}`,
});

/** The decoder of a type, reading the variable `value`. */
export const decoderOf = (
	type: FieldType,
	value: string,
	classes: Classes,
	imports: Imports,
): Decoder => {
	const { list } = type;
	let decoder: (of: string) => Decoder;
	if (list) {
		decoder = (of) => {
			const decode = imports.use(`${RUNTIME}\\Decode`);
			const { of: nested } = list;
			let item: Decoder;
			if (nested) {
				item = decoderOf(nested, "$item", classes, imports);
			} else if (list.nullableItem && list.item !== "mixed") {
				const inner = single(list.item, "\0", classes, imports);
				item = nullable(inner, "$item", 1, imports);
			} else {
				item = single(list.item, "$item", classes, imports);
			}
			const method = list.attribute === "ListOf" ? "listOf" : "mapOf";
			return {
				doc:
					list.attribute === "ListOf"
						? `list<${item.doc}>`
						: `array<string, ${item.doc}>`,
				expression: `${decode}::${method}(${of}, ${closure(item, "$item")})`,
				native: "array",
			};
		};
	} else {
		decoder = (of) => single(type.native, of, classes, imports);
	}
	if (!type.nullable || type.native === "mixed") {
		return decoder(value);
	}
	return nullable(decoder("\0"), value, 2, imports);
};

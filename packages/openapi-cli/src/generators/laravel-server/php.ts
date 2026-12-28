/** The line that marks a generated PHP file. */
export const PHP_HEADER = "// Generated from the API definition. Do not edit.";

const ESCAPES: Readonly<Record<string, string>> = {
	"\n": "\\n",
	"\r": "\\r",
	"\t": "\\t",
	'"': '\\"',
	$: "\\$",
	"\\": "\\\\",
};

const isControl = (character: string): boolean => {
	const code = character.charCodeAt(0);
	return code < 32 || code === 127;
};

const escape = (character: string): string =>
	ESCAPES[character] ??
	(isControl(character)
		? `\\x${character.charCodeAt(0).toString(16).padStart(2, "0")}`
		: character);

/**
 * A PHP string literal that holds exactly this text. Text with control
 * characters is double quoted with everything escaped, so it stays on one line.
 */
export const phpString = (value: string): string => {
	const characters = Array.from(value);
	if (characters.some(isControl)) {
		return `"${characters.map(escape).join("")}"`;
	}
	return `'${value.replaceAll("\\", "\\\\").replaceAll("'", "\\'")}'`;
};

/** Text that can stand in a PHP comment: one line that cannot end it or add a tag. */
export const phpComment = (value: string): string =>
	Array.from(value, (character) => (isControl(character) ? " " : character))
		.join("")
		.replaceAll(/\s+/gu, " ")
		.replaceAll("*/", "* /")
		.replaceAll("?>", "? >")
		.replaceAll("@", "(at)")
		.trim();

/** The names a PHP file imports. Classes are given by their full name. */
export interface Imports {
	readonly render: () => string;
	/** How this file writes a class: its short name, or the full one when that is taken. */
	readonly use: (name: string) => string;
}

const sortKey = (name: string): string =>
	name.replaceAll("\\", " ").toLowerCase();

export const createImports = (
	namespace: string,
	declared?: string,
): Imports => {
	const taken = new Map<string, string>();
	const imported = new Set<string>();
	if (declared) {
		taken.set(declared.toLowerCase(), `${namespace}\\${declared}`);
	}
	return {
		render: () =>
			[...imported]
				.toSorted((left, right) => (sortKey(left) < sortKey(right) ? -1 : 1))
				.map((name) => `use ${name};\n`)
				.join(""),
		use: (name) => {
			const cut = name.lastIndexOf("\\");
			const short = name.slice(cut + 1);
			const known = taken.get(short.toLowerCase());
			if (known !== undefined) {
				return known === name ? short : `\\${name}`;
			}
			taken.set(short.toLowerCase(), name);
			if (name.slice(0, cut) !== namespace) {
				imported.add(name);
			}
			return short;
		},
	};
};

/** A whole PHP file with one class. */
export const phpClass = (
	namespace: string,
	imports: Imports,
	declaration: string,
): string => {
	const uses = imports.render();
	return `<?php

declare(strict_types=1);

${PHP_HEADER}

namespace ${namespace};

${uses}${uses ? "\n" : ""}${declaration}`;
};

/** The doc comment of the parameters that need more than their PHP type. */
export const paramDoc = (
	params: readonly (readonly [type: string, name: string])[],
	indent = "    ",
): string => {
	const [first] = params;
	if (!first) {
		return "";
	}
	if (params.length === 1) {
		return `${indent}/** @param ${first[0]} $${first[1]} */\n`;
	}
	const lines = params
		.map(([type, name]) => `${indent} * @param  ${type}  $${name}\n`)
		.join("");
	return `${indent}/**\n${lines}${indent} */\n`;
};

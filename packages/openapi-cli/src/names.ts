/** `listOpen` becomes `list-open`. */
export const toKebabCase = (name: string): string =>
	name
		.replaceAll(/(?<=[a-z0-9])[A-Z]/gu, (letter) => `-${letter}`)
		.toLowerCase();

/** `books` becomes `Books`. */
export const toPascalCase = (name: string): string =>
	`${name.charAt(0).toUpperCase()}${name.slice(1)}`;

/** Path of an endpoint's files without extension: `books/list-open`. */
export const toFilePath = (groupIds: readonly string[], name: string): string =>
	[...groupIds, name].map(toKebabCase).join("/");

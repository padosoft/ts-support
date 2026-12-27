/**
 * Every text of a definition is data: nothing in it may end a comment, a string
 * or a code block of the output.
 */

/** The text inside a block comment of TypeScript. */
export const commentText = (text: string): string =>
	text.replaceAll("*/", "*\\/");

/** A block comment on one line, or around a text with its own line breaks. */
export const comment = (text: string): string => `/** ${commentText(text)} */`;

/** Names the generated code can write as they are. */
export const isIdentifier = (name: string): boolean =>
	/^[A-Za-z_$][\w$]*$/u.test(name);

/**
 * Prose in Markdown: it cannot open an HTML comment or tag, a code block or a
 * heading of its own.
 */
export const markdownText = (text: string): string =>
	text
		.replaceAll(/[\u2028\u2029]|\r\n?/gu, "\n")
		.replaceAll(/<(?=[!/?A-Za-z])/gu, "&lt;")
		// A block can also start after quote and list markers.
		.replaceAll(
			/^((?:[ \t>]|[-*+][ \t]|\d{1,9}[.)][ \t])*)(```|~~~|#)/gmu,
			"$1\\$2",
		);

/** Prose that must stay on its line, such as a list item or a heading. */
export const markdownLine = (text: string): string =>
	markdownText(text).replaceAll(/\s*\n\s*/gu, " ");

/** A code span, fenced by more backticks than the text holds. */
export const codeSpan = (text: string): string => {
	const line = text.replaceAll(/[\r\n\u2028\u2029]+/gu, " ");
	const longest = Math.max(
		0,
		...(line.match(/`+/gu) ?? []).map((run) => run.length),
	);
	const fence = "`".repeat(longest + 1);
	const pad = longest > 0 ? " " : "";
	return `${fence}${pad}${line}${pad}${fence}`;
};

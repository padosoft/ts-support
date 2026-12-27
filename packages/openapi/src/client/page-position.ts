import type { RequestInput } from "./descriptor";

/** The names a paged endpoint uses. */
export type PageFields =
	| {
			readonly cursor: string;
			readonly items: string;
			readonly next: string;
			readonly style: "cursor";
	  }
	| {
			readonly items: string;
			readonly offset: string;
			readonly style: "offset";
			readonly total: string;
	  };

/** Reads one field of a value, if it is an object that has it. */
export const readField = (value: unknown, name: string): unknown =>
	typeof value === "object" && value !== null
		? // SAFETY: a property read on an object gives `unknown`.
			(value as Record<string, unknown>)[name]
		: undefined;

/** The cursor or offset a request asks for. */
export const readPosition = (
	fields: PageFields,
	input: RequestInput,
): unknown =>
	readField(
		input.query,
		fields.style === "cursor" ? fields.cursor : fields.offset,
	);

/** The same request for another page. */
export const withPosition = <Input extends RequestInput>(
	fields: PageFields,
	input: Input,
	position: number | string,
): Input => ({
	...input,
	query: {
		...(typeof input.query === "object" ? input.query : undefined),
		[fields.style === "cursor" ? fields.cursor : fields.offset]: position,
	},
});

/** Where the page after this one starts, or nothing when this is the last. */
export const nextPosition = (
	fields: PageFields,
	page: unknown,
	input: RequestInput,
): number | string | undefined => {
	if (fields.style === "cursor") {
		const next = readField(page, fields.next);
		return typeof next === "string" && next !== "" ? next : undefined;
	}

	const items = readField(page, fields.items);
	const count = Array.isArray(items) ? items.length : 0;
	const offset = Number(readPosition(fields, input) ?? 0) + count;
	const total = readField(page, fields.total);

	// An empty page ends the walk, whatever the total says.
	return count === 0 || (typeof total === "number" && offset >= total)
		? undefined
		: offset;
};

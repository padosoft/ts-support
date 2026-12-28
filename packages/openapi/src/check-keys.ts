/**
 * Refuses keys a definition does not have. A misspelled one would be ignored in
 * silence, and `scope` for `scopes` leaves an endpoint without its protection.
 */

/**
 * What the value of an unknown key would have to be, so nothing is. An object,
 * because a literal would turn the whole definition into `never`, and the
 * compiler would then blame every key.
 */
export interface UnknownKey<Name> {
	readonly "This key is not known": Name;
}

/** Makes each key outside `Known` a compile error that names it. */
export type NoUnknownKeys<Value, Known extends PropertyKey> = {
	readonly [Key in Exclude<keyof Value, Known>]: UnknownKey<Key>;
};

/** How many single edits turn one word into the other. */
const distance = (from: string, to: string): number => {
	let row = Array.from({ length: to.length + 1 }, (_, index) => index);

	for (const [i, letter] of [...from].entries()) {
		const next = [i + 1];

		for (const [j, other] of [...to].entries()) {
			next.push(
				Math.min(
					(row[j] ?? 0) + (letter === other ? 0 : 1),
					(row[j + 1] ?? 0) + 1,
					(next[j] ?? 0) + 1,
				),
			);
		}

		row = next;
	}

	return row.at(-1) ?? 0;
};

/** The keys of a type, each once: the compiler refuses a list that lacks one. */
export type KeyList<Shape> = Readonly<Record<keyof Required<Shape>, true>>;

/**
 * @param value - What was written. Anything but an object is left to other checks.
 * @param known - The keys it may have.
 * @param where - Names the place in the message.
 * @throws {Error} Naming the unknown key and the nearest one that exists.
 */
export const checkKeys = (
	value: unknown,
	known: Readonly<Record<string, true>>,
	where: string,
): void => {
	if (typeof value !== "object" || value === null) {
		return;
	}

	for (const key of Object.keys(value)) {
		if (Object.hasOwn(known, key)) {
			continue;
		}

		const lower = key.toLowerCase();
		const apart = (name: string): number => distance(lower, name.toLowerCase());
		const [nearest = ""] = Object.keys(known).toSorted(
			(left, right) => apart(left) - apart(right),
		);
		// More than two edits away, a suggestion is likely to be wrong.
		const near = apart(nearest) <= 2 ? nearest : undefined;
		const hint = near
			? `Did you mean "${near}"?`
			: `The keys are ${Object.keys(known).join(", ")}.`;

		throw new Error(`Unknown key "${key}" in ${where}. ${hint}`);
	}
};

// The rest is for callers without types, who would else get a `TypeError` from
// deep inside, or a part that is silently ignored.

/** @throws {Error} When the value was not made by the named function. */
export const requireMade = (
	value: unknown,
	maker: string,
	what: string,
): void => {
	if (
		typeof value !== "object" ||
		value === null ||
		!("~definedBy" in value) ||
		value["~definedBy"] !== maker
	) {
		throw new Error(`Expected ${what} to be made with ${maker}.`);
	}
};

/** @throws {Error} When the field is missing or not of this kind. */
export const requireField = (
	value: unknown,
	kind: "list" | "object" | "text",
	name: string,
	where: string,
): void => {
	const fits =
		kind === "list"
			? Array.isArray(value)
			: kind === "text"
				? typeof value === "string"
				: typeof value === "object" && value !== null;

	if (!fits) {
		const article = { list: "a list", object: "an object", text: "a text" }[
			kind
		];
		throw new Error(`Expected \`${name}\` in ${where}, as ${article}.`);
	}
};

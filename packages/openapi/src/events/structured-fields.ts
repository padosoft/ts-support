// Structured Field Values, after the algorithms of RFC 9651 section 4
// (which includes all of RFC 8941).

/** A Token: an unquoted word. */
export class Token {
	readonly value: string;
	/** Holds the word as written. */
	constructor(value: string) {
		this.value = value;
	}
}

/** A Decimal. It is kept apart from Integer, which is a plain number here. */
export class Decimal {
	readonly value: number;
	/** Holds a number with up to three decimal places. */
	constructor(value: number) {
		this.value = value;
	}
}

/** A Date, in seconds since 1970. */
export class SfDate {
	readonly seconds: number;
	/** Holds a whole number of seconds. */
	constructor(seconds: number) {
		this.seconds = seconds;
	}
}

/** A Display String: any Unicode text. */
export class DisplayString {
	readonly value: string;
	/** Holds the decoded text. */
	constructor(value: string) {
		this.value = value;
	}
}

/** A value without parameters. A `number` is an Integer and a byte array a Byte Sequence. */
export type BareItem =
	| Decimal
	| DisplayString
	| SfDate
	| Token
	| Uint8Array<ArrayBuffer>
	| boolean
	| number
	| string;

/** Parameters in the order they were written. */
export type Parameters = ReadonlyMap<string, BareItem>;

/** A value with its parameters. */
export interface Item {
	readonly parameters: Parameters;
	readonly value: BareItem;
}

/** A list in parentheses with its parameters. */
export interface InnerList {
	readonly items: readonly Item[];
	readonly parameters: Parameters;
}

/** A member of a List or a Dictionary. */
export type Member = InnerList | Item;

/** Thrown for a field that does not follow the syntax. */
export class MalformedFieldError extends Error {
	/** Says which rule was broken, without repeating the field. */
	constructor(message: string) {
		super(message);
		this.name = "MalformedFieldError";
	}
}

/** Tells an inner list from an item. */
export const isInnerList = (member: Member): member is InnerList =>
	"items" in member;

/** Writes bytes in base64, with padding. */
export const toBase64 = (bytes: Uint8Array): string => {
	let binary = "";
	for (const byte of bytes) {
		binary += String.fromCharCode(byte);
	}
	return btoa(binary);
};

/** Reads base64. Returns `undefined` for text that is not base64. */
export const fromBase64 = (
	text: string,
): Uint8Array<ArrayBuffer> | undefined => {
	if (!/^[A-Za-z0-9+/]*={0,2}$/u.test(text)) {
		return undefined;
	}
	try {
		return Uint8Array.from(atob(text), (character) => character.charCodeAt(0));
	} catch {
		return undefined;
	}
};

const KEY = /[a-z*][a-z0-9_\-.*]*/uy;
const NUMBER = /-?[0-9]+(?:\.[0-9]*)?/uy;
const STRING = /"(?:[ !#-[\]-~]|\\["\\])*"/uy;
const TOKEN = /[A-Za-z*][A-Za-z0-9!#$%&'*+\-.^_`|~:/]*/uy;
const BYTES = /:[A-Za-z0-9+/=]*:/uy;
const BOOLEAN = /\?[01]/uy;
const DISPLAY = /%"(?:[ !#$&-~]|%[0-9a-f]{2})*"/uy;
const NOT_ASCII = /[\u{80}-\u{10ffff}]/u;

const createReader = (field: string) => {
	if (NOT_ASCII.test(field)) {
		throw new MalformedFieldError("The field is not ASCII.");
	}
	let end = field.length;
	while (field[end - 1] === " ") {
		end -= 1;
	}
	const input = field.slice(0, end);
	let at = 0;

	const peek = (): string => input[at] ?? "";
	const skip = (characters: string): void => {
		while (at < input.length && characters.includes(peek())) {
			at += 1;
		}
	};
	const take = (pattern: RegExp, what: string): string => {
		pattern.lastIndex = at;
		const match = pattern.exec(input)?.[0];
		if (match === undefined) {
			throw new MalformedFieldError(`Bad ${what}.`);
		}
		at += match.length;
		return match;
	};

	const readNumber = (): Decimal | number => {
		const text = take(NUMBER, "number");
		const digits = text.startsWith("-") ? text.slice(1) : text;
		const dot = digits.indexOf(".");
		if (dot === -1) {
			if (digits.length > 15) {
				throw new MalformedFieldError("Integer too long.");
			}
			return Number(text);
		}
		const fraction = digits.length - dot - 1;
		if (dot > 12 || fraction < 1 || fraction > 3) {
			throw new MalformedFieldError("Bad decimal.");
		}
		return new Decimal(Number(text));
	};

	const readBare = (): BareItem => {
		const first = peek();
		if (/^[-0-9]$/u.test(first)) {
			return readNumber();
		}
		if (first === '"') {
			return take(STRING, "string")
				.slice(1, -1)
				.replaceAll(/\\(["\\])/gu, "$1");
		}
		if (/^[A-Za-z*]$/u.test(first)) {
			return new Token(take(TOKEN, "token"));
		}
		if (first === ":") {
			const bytes = fromBase64(take(BYTES, "byte sequence").slice(1, -1));
			if (!bytes) {
				throw new MalformedFieldError("Bad base64.");
			}
			return bytes;
		}
		if (first === "?") {
			return take(BOOLEAN, "boolean") === "?1";
		}
		if (first === "@") {
			at += 1;
			const seconds = readNumber();
			if (typeof seconds !== "number") {
				throw new MalformedFieldError("A date is an integer.");
			}
			return new SfDate(seconds);
		}
		if (first === "%") {
			const encoded = take(DISPLAY, "display string").slice(2, -1);
			try {
				// Fails on bytes that are not UTF-8.
				return new DisplayString(decodeURIComponent(encoded));
			} catch {
				throw new MalformedFieldError("Bad UTF-8.");
			}
		}
		throw new MalformedFieldError("Unknown item type.");
	};

	const readParameters = (): Map<string, BareItem> => {
		const parameters = new Map<string, BareItem>();
		while (peek() === ";") {
			at += 1;
			skip(" ");
			const key = take(KEY, "key");
			let value: BareItem = true;
			if (peek() === "=") {
				at += 1;
				value = readBare();
			}
			parameters.set(key, value);
		}
		return parameters;
	};

	const readItem = (): Item => {
		const value = readBare();
		return { parameters: readParameters(), value };
	};

	const readMember = (): Member => {
		if (peek() !== "(") {
			return readItem();
		}
		at += 1;
		const items: Item[] = [];
		while (at < input.length) {
			skip(" ");
			if (peek() === ")") {
				at += 1;
				return { items, parameters: readParameters() };
			}
			items.push(readItem());
			if (peek() !== " " && peek() !== ")") {
				throw new MalformedFieldError("Bad inner list.");
			}
		}
		throw new MalformedFieldError("The inner list is not closed.");
	};

	const readSeparator = (): void => {
		skip(" \t");
		if (at >= input.length) {
			return;
		}
		if (peek() !== ",") {
			throw new MalformedFieldError("A comma was expected.");
		}
		at += 1;
		skip(" \t");
		if (at >= input.length) {
			throw new MalformedFieldError("Trailing comma.");
		}
	};

	skip(" ");

	return {
		done: (): boolean => at >= input.length,
		readItem,
		readMember,
		readDictionaryEntry: (): readonly [string, Member] => {
			const key = take(KEY, "key");
			if (peek() === "=") {
				at += 1;
				return [key, readMember()];
			}
			return [key, { parameters: readParameters(), value: true }];
		},
		readSeparator,
	};
};

/**
 * Parses a Dictionary field, such as `Signature-Input`.
 *
 * @throws {MalformedFieldError} When the field does not follow the syntax.
 */
export const parseDictionary = (field: string): Map<string, Member> => {
	const reader = createReader(field);
	const members = new Map<string, Member>();
	while (!reader.done()) {
		const [key, member] = reader.readDictionaryEntry();
		members.set(key, member);
		reader.readSeparator();
	}
	return members;
};

/**
 * Parses a List field.
 *
 * @throws {MalformedFieldError} When the field does not follow the syntax.
 */
export const parseList = (field: string): Member[] => {
	const reader = createReader(field);
	const members: Member[] = [];
	while (!reader.done()) {
		members.push(reader.readMember());
		reader.readSeparator();
	}
	return members;
};

/**
 * Parses an Item field.
 *
 * @throws {MalformedFieldError} When the field does not follow the syntax.
 */
export const parseItem = (field: string): Item => {
	const reader = createReader(field);
	const item = reader.readItem();
	if (!reader.done()) {
		throw new MalformedFieldError("Unexpected characters after the item.");
	}
	return item;
};

const serializeKey = (key: string): string => {
	if (!/^[a-z*][a-z0-9_\-.*]*$/u.test(key)) {
		throw new MalformedFieldError("Bad key.");
	}
	return key;
};

const serializeInteger = (value: number): string => {
	if (!Number.isInteger(value) || Math.abs(value) > 999_999_999_999_999) {
		throw new MalformedFieldError("Not an integer of up to 15 digits.");
	}
	return String(value);
};

const serializeDecimal = (value: number): string => {
	// Round to three places, ties to the even digit.
	const scaled = value * 1000;
	const floor = Math.floor(scaled);
	const rest = scaled - floor;
	const up = rest > 0.5 || (rest === 0.5 && floor % 2 !== 0);
	const rounded = (up ? floor + 1 : floor) / 1000;
	if (!Number.isFinite(rounded) || Math.abs(rounded) >= 1_000_000_000_000) {
		throw new MalformedFieldError("Decimal too long.");
	}
	const text = rounded.toFixed(3).replace(/0+$/u, "");
	return text.endsWith(".") ? `${text}0` : text;
};

const serializeString = (value: string): string => {
	if (!/^[ -~]*$/u.test(value)) {
		throw new MalformedFieldError("A string must be printable ASCII.");
	}
	return `"${value.replaceAll(/["\\]/gu, "\\$&")}"`;
};

const serializeDisplayString = (value: string): string => {
	let text = "";
	for (const byte of new TextEncoder().encode(value)) {
		const plain =
			byte >= 0x20 && byte <= 0x7e && byte !== 0x22 && byte !== 0x25;
		text += plain
			? String.fromCharCode(byte)
			: `%${byte.toString(16).padStart(2, "0")}`;
	}
	return `%"${text}"`;
};

const serializeBare = (value: BareItem): string => {
	if (typeof value === "number") {
		return serializeInteger(value);
	}
	if (typeof value === "string") {
		return serializeString(value);
	}
	if (typeof value === "boolean") {
		return value ? "?1" : "?0";
	}
	if (value instanceof Token) {
		if (!/^[A-Za-z*][A-Za-z0-9!#$%&'*+\-.^_`|~:/]*$/u.test(value.value)) {
			throw new MalformedFieldError("Bad token.");
		}
		return value.value;
	}
	if (value instanceof Decimal) {
		return serializeDecimal(value.value);
	}
	if (value instanceof SfDate) {
		return `@${serializeInteger(value.seconds)}`;
	}
	if (value instanceof DisplayString) {
		return serializeDisplayString(value.value);
	}
	return `:${toBase64(value)}:`;
};

const serializeParameters = (parameters: Parameters): string =>
	[...parameters]
		.map(
			([key, value]) =>
				`;${serializeKey(key)}${value === true ? "" : `=${serializeBare(value)}`}`,
		)
		.join("");

/**
 * Writes an Item.
 *
 * @throws {MalformedFieldError} When a value cannot be written.
 */
export const serializeItem = ({ parameters, value }: Item): string =>
	`${serializeBare(value)}${serializeParameters(parameters)}`;

/**
 * Writes an Item or an inner list.
 *
 * @throws {MalformedFieldError} When a value cannot be written.
 */
export const serializeMember = (member: Member): string =>
	isInnerList(member)
		? `(${member.items.map(serializeItem).join(" ")})${serializeParameters(member.parameters)}`
		: serializeItem(member);

/**
 * Writes a List.
 *
 * @throws {MalformedFieldError} When a value cannot be written.
 */
export const serializeList = (members: readonly Member[]): string =>
	members.map(serializeMember).join(", ");

/**
 * Writes a Dictionary.
 *
 * @throws {MalformedFieldError} When a key or a value cannot be written.
 */
export const serializeDictionary = (
	members: ReadonlyMap<string, Member>,
): string =>
	[...members]
		.map(([key, member]) =>
			!isInnerList(member) && member.value === true
				? `${serializeKey(key)}${serializeParameters(member.parameters)}`
				: `${serializeKey(key)}=${serializeMember(member)}`,
		)
		.join(", ");

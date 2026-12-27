import { z } from "zod";

const PREFIX = /^[a-z][a-z0-9]*$/u;

/**
 * An id with the prefix of its kind, such as `sto_01k6`.
 *
 * @throws {Error} When the prefix is not lower case letters and digits.
 */
export const id = (prefix: string): z.ZodString => {
	if (!PREFIX.test(prefix)) {
		throw new Error(`Expected a lower case prefix, found "${prefix}".`);
	}

	return z
		.string()
		.max(100)
		.regex(new RegExp(`^${prefix}_[0-9A-Za-z-]+$`, "u"));
};

/** A moment in time, in RFC 3339 form: `2026-03-16T09:30:00Z`. */
export const timestamp = (): z.ZodISODateTime =>
	z.iso.datetime({ offset: true });

/** A calendar day: `2026-03-16`. */
export const day = (): z.ZodISODate => z.iso.date();

/** An amount as a decimal string, so no digit is lost, with an ISO 4217 currency. */
export const money = (): z.ZodObject<{
	amount: z.ZodString;
	currency: z.ZodString;
}> =>
	z.object({
		amount: z.string().regex(/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/u),
		currency: z.string().regex(/^[A-Z]{3}$/u),
	});

/** A BCP 47 language tag, such as `it` or `en-GB`. Checks the shape, not the registry. */
export const locale = (): z.ZodString =>
	z
		.string()
		.max(35)
		.regex(/^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/u);

/**
 * A list of known values that may grow. Any text is accepted, so a client keeps
 * working when a new value appears. JSON Schema lists the known values in
 * `x-open-enum`.
 *
 * @example
 * openEnum(["draft", "published"]) // "draft" | "published" | any other string
 */
export const openEnum = <const Value extends string>(
	values: readonly [Value, ...Value[]],
): z.ZodType<Value | (string & {}), Value | (string & {})> =>
	z.string().meta({ examples: [...values], "x-open-enum": [...values] });

/** A SHA-256 digest written as in `Content-Digest` (RFC 9530): `sha-256=:base64:`. */
export const digest = (): z.ZodString =>
	z.string().regex(/^sha-256=:[A-Za-z0-9+/]{43}=:$/u);

/** Text written by a third party. It is marked so agents treat it as data. */
export const untrustedText = (): z.ZodString =>
	z.string().meta({ "x-untrusted": true });

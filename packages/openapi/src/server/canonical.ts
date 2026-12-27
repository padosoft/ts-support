/** JSON with the keys of every object sorted, so equal values give equal text. */
export const canonicalJson = (value: unknown): string =>
	JSON.stringify(value, (_key, current: unknown) =>
		typeof current === "object" && current !== null && !Array.isArray(current)
			? Object.fromEntries(
					Object.entries(current).toSorted(([left], [right]) =>
						left < right ? -1 : Number(left > right),
					),
				)
			: current,
	) ?? "null";

/** Base64 for addresses and headers, without padding. */
export const toBase64Url = (bytes: Uint8Array): string =>
	btoa(String.fromCodePoint(...bytes))
		.replaceAll("+", "-")
		.replaceAll("/", "_")
		.replaceAll("=", "");

/** @throws {Error} When the text is not base64. */
export const fromBase64Url = (text: string): Uint8Array<ArrayBuffer> =>
	Uint8Array.from(
		atob(text.replaceAll("-", "+").replaceAll("_", "/")),
		(character) => character.codePointAt(0) ?? 0,
	);

/** SHA-256 of a text or of bytes, as base64url. */
export const sha256 = async (
	value: string | Uint8Array<ArrayBuffer>,
): Promise<string> =>
	toBase64Url(
		new Uint8Array(
			await crypto.subtle.digest(
				"SHA-256",
				typeof value === "string" ? new TextEncoder().encode(value) : value,
			),
		),
	);

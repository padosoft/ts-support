const DEFAULT_MAX_LENGTH = 256;

/**
 * Compares two secrets without returning early at the first difference.
 * Input longer than `maxLength` is unequal, so an oversized value cannot be used
 * to make the comparison expensive.
 */
export const constantTimeEqual = (
	a: string,
	b: string,
	options: { maxLength?: number } = {},
): boolean => {
	const { maxLength = DEFAULT_MAX_LENGTH } = options;
	if (a.length > maxLength || b.length > maxLength) return false;

	let difference = a.length ^ b.length;
	for (let index = 0; index < Math.max(a.length, b.length); index++) {
		// charCodeAt past the end is NaN, which `|| 0` turns into 0.
		difference |= (a.charCodeAt(index) || 0) ^ (b.charCodeAt(index) || 0);
	}
	return difference === 0;
};

/** Lowercase hexadecimal, two digits per byte. */
export const toHex = (bytes: ArrayLike<number>): string =>
	Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

/** SHA-256 as hexadecimal. Needs the Web Crypto API (`crypto.subtle`). */
export const sha256Hex = async (
	input: string | Uint8Array,
): Promise<string> => {
	// Copying gives an ArrayBuffer-backed array holding exactly the viewed bytes.
	const bytes =
		typeof input === "string"
			? new TextEncoder().encode(input)
			: new Uint8Array(input);
	const digest = await crypto.subtle.digest("SHA-256", bytes);
	return toHex(new Uint8Array(digest));
};

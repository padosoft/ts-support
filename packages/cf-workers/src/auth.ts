import { constantTimeEqual } from "@padosoft/utilities/lib/crypto";

export interface TokenOptions {
	/** Shortest configured secret that is accepted. Default `1`. */
	minLength?: number;
	/** Longest token that is compared. Default `256`. */
	maxLength?: number;
}

/**
 * True only when `provided` is the configured secret. While the secret is unset,
 * empty or shorter than `minLength`, every token is rejected.
 */
export const isValidToken = (
	provided: string | null | undefined,
	expected: string | null | undefined,
	options: TokenOptions = {},
): boolean => {
	const { minLength = 1, maxLength } = options;
	if (!expected || expected.length < Math.max(minLength, 1)) return false;
	if (!provided) return false;

	return constantTimeEqual(
		provided,
		expected,
		maxLength === undefined ? {} : { maxLength },
	);
};

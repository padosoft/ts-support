/**
 * Milliseconds to wait from a `Retry-After` header (RFC 9110 §10.2.3): seconds
 * or an HTTP date. `undefined` when missing or unreadable.
 */
export const parseRetryAfter = (
	value: string | null | undefined,
	now: number = Date.now(),
): number | undefined => {
	const text = value?.trim();
	if (!text) return;
	if (/^\d+$/.test(text)) return Number(text) * 1000;
	// An HTTP date always names the month; a bare number like "1.5" must not parse.
	if (!/[a-z]/i.test(text)) return;
	const date = Date.parse(text);
	if (Number.isNaN(date)) return;
	return Math.max(0, date - now);
};

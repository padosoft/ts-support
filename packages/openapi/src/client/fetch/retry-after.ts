/**
 * How long the `Retry-After` header of an answer asks to wait, in milliseconds.
 * The header holds seconds, or an HTTP date in any of the three forms of RFC
 * 9110. All of them are GMT.
 *
 * @param now The time a date is compared with, in milliseconds since 1970. A
 * date in the past gives 0.
 * @returns Nothing when the header is missing or cannot be read.
 *
 * @example
 * const wait = retryAfterMs(response, Date.now()) ?? 1000;
 */
export const retryAfterMs = (
	response: Pick<Response, "headers">,
	now: number,
): number | undefined => {
	// `Headers` has already trimmed it.
	const value = response.headers.get("retry-after") ?? "";

	if (/^\d+$/u.test(value)) {
		return Number(value) * 1000;
	}

	// Every HTTP date starts with a day's name. The `asctime` form names no zone,
	// and would be read as local time.
	const date = /^[a-z]{3}/iu.test(value)
		? Date.parse(value.endsWith("GMT") ? value : `${value} GMT`)
		: Number.NaN;

	return Number.isNaN(date) ? undefined : Math.max(0, date - now);
};

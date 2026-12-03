/**
 * A copy of `input` without the listed headers: use it before forwarding a
 * request, so that headers meant for the Worker never reach the origin.
 */
export const withoutHeaders = (
	input: Headers | Record<string, string> | [string, string][],
	names: readonly string[],
): Headers => {
	const headers = new Headers(input);
	for (const name of names) headers.delete(name);
	return headers;
};

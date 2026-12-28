const ENTITY_TAG = /(?:W\/)?"[^"]*"/gu;

const quote = (etag: string): string =>
	etag.startsWith('"') || etag.startsWith('W/"') ? etag : `"${etag}"`;

/**
 * Compares an `If-Match` header with the current `ETag` (RFC 9110). The
 * comparison is strong, so weak tags never match. `*` matches any record that
 * exists.
 *
 * @param header - Value of `If-Match`.
 * @param etag - Current tag, with or without quotes. `undefined` when there is no record.
 */
export const matchesIfMatch = (
	header: string,
	etag: string | undefined,
): boolean => {
	if (etag === undefined) {
		return false;
	}

	if (header.trim() === "*") {
		return true;
	}

	const current = quote(etag);
	const tags: readonly string[] = header.match(ENTITY_TAG) ?? [];

	return !current.startsWith("W/") && tags.includes(current);
};

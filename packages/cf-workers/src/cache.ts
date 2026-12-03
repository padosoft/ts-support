const SHARED_CACHE_HEADERS = [
	"CDN-Cache-Control",
	"Cloudflare-CDN-Cache-Control",
	"Surrogate-Control",
	"Expires",
] as const;

// The headers whose directives a shared cache may obey.
const STORAGE_HEADERS = [
	"Cache-Control",
	"CDN-Cache-Control",
	"Cloudflare-CDN-Cache-Control",
	"Surrogate-Control",
] as const;

// Request headers that make a response one visitor's own.
const PERSONAL_VARY = new Set(["*", "cookie", "authorization"]);

/** The directives of a `Cache-Control` value: lowercase names, unquoted values. */
export const parseCacheControl = (
	value: string | null | undefined,
): Map<string, string> => {
	const directives = new Map<string, string>();
	for (const token of value?.split(",") ?? []) {
		const [rawName = "", ...rawValue] = token.split("=");
		const name = rawName.trim().toLowerCase();
		if (!name) continue;
		directives.set(
			name,
			rawValue
				.join("=")
				.trim()
				.replace(/^"(.*)"$/, "$1")
				.trim(),
		);
	}
	return directives;
};

const seconds = (value: string | undefined): number | undefined =>
	value !== undefined && /^\d{1,10}$/.test(value) ? Number(value) : undefined;

const forbidsStorage = (directives: Map<string, string>): boolean =>
	directives.has("private") ||
	directives.has("no-store") ||
	directives.has("no-cache");

// Private, not storable, or fresh for no time at all.
const forbidsCaching = (directives: Map<string, string>): boolean => {
	if (forbidsStorage(directives)) return true;
	const age = directives.has("s-maxage") ? "s-maxage" : "max-age";
	return directives.has(age) && !seconds(directives.get(age));
};

/**
 * Whether a `Cache-Control` value declares the response storable by a shared
 * cache: `s-maxage` above zero, or `public` with no `max-age` of zero.
 */
export const isSharedCacheAllowed = (
	value: string | null | undefined,
): boolean => {
	const directives = parseCacheControl(value);
	if (forbidsStorage(directives)) return false;

	const sharedMaxAge = seconds(directives.get("s-maxage"));
	if (sharedMaxAge !== undefined) return sharedMaxAge > 0;
	if (!directives.has("public")) return false;

	const maxAge = seconds(directives.get("max-age"));
	return maxAge === undefined || maxAge > 0;
};

/** Removes every header that addresses shared caches other than `Cache-Control`. */
export const stripSharedCacheHeaders = (headers: Headers): void => {
	for (const name of SHARED_CACHE_HEADERS) headers.delete(name);
};

/** Makes a response one that no shared cache may store. */
export const enforcePrivateNoStore = (headers: Headers): void => {
	stripSharedCacheHeaders(headers);
	headers.set("Cache-Control", "private, no-store");
};

/**
 * Whether a response may be put into a shared cache: a successful, complete
 * answer to a `GET`, without cookies, not varying by visitor, that none of its
 * cache headers forbids. It cannot tell that a body depends on the user unless
 * the response says so: such a response must say `private, no-store`.
 */
export const isCacheableResponse = (
	request: Request,
	response: Response,
): boolean => {
	if (request.method !== "GET") return false;
	if (!response.ok || response.status === 206) return false;
	if (response.headers.has("Set-Cookie")) return false;
	const vary = response.headers.get("Vary")?.split(",") ?? [];
	if (vary.some((name) => PERSONAL_VARY.has(name.trim().toLowerCase()))) {
		return false;
	}
	const forbidden = STORAGE_HEADERS.some((name) =>
		forbidsCaching(parseCacheControl(response.headers.get(name))),
	);
	if (forbidden) return false;

	if (request.headers.has("Authorization")) {
		const directives = parseCacheControl(response.headers.get("Cache-Control"));
		return directives.has("public") || directives.has("s-maxage");
	}
	return true;
};

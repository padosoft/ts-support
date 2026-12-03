import { describe, expect, it } from "bun:test";
import {
	enforcePrivateNoStore,
	isCacheableResponse,
	isSharedCacheAllowed,
	parseCacheControl,
	stripSharedCacheHeaders,
} from "../src/cache";

const get = (headers: Record<string, string> = {}, method = "GET"): Request =>
	new Request("https://example.test/page", { method, headers });

const response = (
	headers: Record<string, string> = {},
	status = 200,
): Response => new Response(null, { status, headers });

describe("parseCacheControl", () => {
	it("reads directives whatever the case, spacing and quoting", () => {
		const directives = parseCacheControl(
			'Public, S-MaxAge= 30, max-age="60",, ',
		);
		expect(directives.get("public")).toBe("");
		expect(directives.get("s-maxage")).toBe("30");
		expect(directives.get("max-age")).toBe("60");
		expect(directives.size).toBe(3);
	});

	it("is empty without a header", () => {
		expect(parseCacheControl(null).size).toBe(0);
		expect(parseCacheControl(undefined).size).toBe(0);
	});
});

describe("isSharedCacheAllowed", () => {
	it.each([
		["s-maxage=30", true],
		["public, max-age=60", true],
		["public", true],
		["s-maxage=0, public, max-age=60", false],
		["public, max-age=0", false],
		["max-age=60", false],
		["private, s-maxage=30", false],
		["no-store", false],
		["no-cache, public", false],
		["", false],
	])("%s", (value, expected) => {
		expect(isSharedCacheAllowed(value)).toBe(expected);
	});
});

describe("stripping shared cache headers", () => {
	const shared = {
		"CDN-Cache-Control": "max-age=60",
		"Cloudflare-CDN-Cache-Control": "max-age=60",
		"Surrogate-Control": "max-age=60",
		Expires: "Thu, 01 Jan 2099 00:00:00 GMT",
		"Cache-Control": "public, s-maxage=60",
	};

	it("removes what addresses shared caches and keeps Cache-Control", () => {
		const headers = new Headers(shared);
		stripSharedCacheHeaders(headers);
		expect([...headers.keys()]).toEqual(["cache-control"]);
	});

	it("forces private, no-store", () => {
		const headers = new Headers(shared);
		enforcePrivateNoStore(headers);
		expect([...headers]).toEqual([["cache-control", "private, no-store"]]);
	});
});

describe("isCacheableResponse", () => {
	it("accepts a successful GET with nothing against it", () => {
		expect(isCacheableResponse(get(), response())).toBe(true);
		expect(
			isCacheableResponse(get(), response({ "Cache-Control": "max-age=60" })),
		).toBe(true);
		expect(
			isCacheableResponse(
				get(),
				response({ "Cache-Control": "max-age=0, s-maxage=60" }),
			),
		).toBe(true);
	});

	it.each(["HEAD", "POST", "PUT", "DELETE", "OPTIONS"])(
		"rejects %s",
		(method) => {
			expect(isCacheableResponse(get({}, method), response())).toBe(false);
		},
	);

	it.each([206, 301, 302, 400, 404, 500, 503])(
		"rejects status %i",
		(status) => {
			expect(isCacheableResponse(get(), response({}, status))).toBe(false);
		},
	);

	it.each([
		"private",
		'private="Set-Cookie"',
		"no-store",
		"no-cache",
		"max-age=0",
		"max-age=nonsense",
		"s-maxage=0",
		"public, max-age=60, s-maxage=0",
	])("rejects Cache-Control: %s", (value) => {
		expect(
			isCacheableResponse(get(), response({ "Cache-Control": value })),
		).toBe(false);
	});

	it.each(["Cookie", "Accept-Encoding, authorization", "accept, COOKIE"])(
		"rejects a response that depends on the visitor: Vary: %s",
		(vary) => {
			expect(
				isCacheableResponse(
					get({ Cookie: "session=1" }),
					response({ "Cache-Control": "max-age=60", Vary: vary }),
				),
			).toBe(false);
		},
	);

	it.each([
		["CDN-Cache-Control", "no-store"],
		["CDN-Cache-Control", "private"],
		["CDN-Cache-Control", "s-maxage=0"],
		["Cloudflare-CDN-Cache-Control", "no-cache"],
		["Cloudflare-CDN-Cache-Control", "max-age=0"],
		["Surrogate-Control", "no-store"],
	])("rejects %s: %s beside a public Cache-Control", (name, value) => {
		expect(
			isCacheableResponse(
				get(),
				response({ "Cache-Control": "public, max-age=60", [name]: value }),
			),
		).toBe(false);
	});

	it("accepts CDN headers that allow caching", () => {
		expect(
			isCacheableResponse(
				get(),
				response({
					"Cache-Control": "public, max-age=60",
					"CDN-Cache-Control": "max-age=600",
					Vary: "Accept-Encoding",
				}),
			),
		).toBe(true);
	});

	it("rejects a response that sets a cookie or varies on everything", () => {
		expect(isCacheableResponse(get(), response({ "Set-Cookie": "id=1" }))).toBe(
			false,
		);
		expect(
			isCacheableResponse(get(), response({ Vary: "Accept-Encoding, *" })),
		).toBe(false);
	});

	it("shares an authorized request only when the response says so", () => {
		const authorized = get({ Authorization: "Bearer token" });
		expect(isCacheableResponse(authorized, response())).toBe(false);
		expect(
			isCacheableResponse(
				authorized,
				response({ "Cache-Control": "max-age=60" }),
			),
		).toBe(false);
		for (const value of ["public, max-age=60", "s-maxage=60"]) {
			expect(
				isCacheableResponse(authorized, response({ "Cache-Control": value })),
			).toBe(true);
		}
	});
});

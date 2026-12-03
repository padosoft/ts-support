import { describe, expect, it } from "bun:test";
import { clientIp, forwardClientIp } from "../src/client-ip";

const request = (headers: Record<string, string>): Request =>
	new Request("https://example.test/", { headers });

describe("clientIp", () => {
	it("reads CF-Connecting-IP from a request or its headers", () => {
		const incoming = request({ "CF-Connecting-IP": " 203.0.113.7 " });
		expect(clientIp(incoming)).toBe("203.0.113.7");
		expect(clientIp(incoming.headers)).toBe("203.0.113.7");
	});

	it("never falls back to a header the client controls", () => {
		const spoofed = request({
			"X-Forwarded-For": "198.51.100.1",
			"True-Client-IP": "198.51.100.2",
			"X-Real-IP": "198.51.100.3",
		});
		expect(clientIp(spoofed)).toBeNull();
		expect(clientIp(request({ "CF-Connecting-IP": "  " }))).toBeNull();
	});
});

describe("forwardClientIp", () => {
	it("sets the custom header from CF-Connecting-IP", () => {
		const headers = new Headers({ "X-App-Client-IP": "198.51.100.9" });
		forwardClientIp(
			headers,
			"X-App-Client-IP",
			request({ "CF-Connecting-IP": "203.0.113.7" }),
		);
		expect(headers.get("X-App-Client-IP")).toBe("203.0.113.7");
	});

	it("removes an incoming value when there is no visitor IP", () => {
		const headers = new Headers({ "x-app-client-ip": "198.51.100.9" });
		forwardClientIp(headers, "X-App-Client-IP", request({}));
		expect(headers.has("X-App-Client-IP")).toBe(false);
	});

	it("reads the IP before deleting when both headers are the same object", () => {
		const headers = new Headers({ "CF-Connecting-IP": "203.0.113.7" });
		forwardClientIp(headers, "CF-Connecting-IP", headers);
		expect(headers.get("CF-Connecting-IP")).toBe("203.0.113.7");
	});
});

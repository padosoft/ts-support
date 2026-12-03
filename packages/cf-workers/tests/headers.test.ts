import { describe, expect, it } from "bun:test";
import { withoutHeaders } from "../src/headers";

describe("withoutHeaders", () => {
	it("copies the headers without the listed names, whatever their case", () => {
		const input = new Headers({
			Authorization: "Bearer keep",
			"X-Internal-Token": "drop",
			Accept: "text/html",
		});
		const output = withoutHeaders(input, ["x-internal-token", "X-Absent"]);
		expect(output.get("Authorization")).toBe("Bearer keep");
		expect(output.get("Accept")).toBe("text/html");
		expect(output.has("X-Internal-Token")).toBe(false);
	});

	it("leaves the input untouched", () => {
		const input = new Headers({ "X-Internal-Token": "value" });
		withoutHeaders(input, ["X-Internal-Token"]);
		expect(input.get("X-Internal-Token")).toBe("value");
	});

	it("accepts an object or a list of pairs", () => {
		expect(withoutHeaders({ a: "1", b: "2" }, ["a"]).get("b")).toBe("2");
		expect(withoutHeaders([["a", "1"]], []).get("a")).toBe("1");
	});

	it("keeps every Set-Cookie", () => {
		const input = new Headers();
		input.append("Set-Cookie", "a=1");
		input.append("Set-Cookie", "b=2");
		expect(withoutHeaders(input, []).getSetCookie()).toEqual(["a=1", "b=2"]);
	});
});

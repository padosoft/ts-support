import { describe, expect, it } from "bun:test";
import { constantTimeEqual, sha256Hex, toHex } from "../../src/lib/crypto";

describe("constantTimeEqual", () => {
	it("accepts equal strings", () => {
		expect(constantTimeEqual("abc", "abc")).toBe(true);
		expect(constantTimeEqual("", "")).toBe(true);
		expect(constantTimeEqual("pàss-🔑", "pàss-🔑")).toBe(true);
	});

	it("rejects different strings, whatever the position or length", () => {
		expect(constantTimeEqual("abc", "abd")).toBe(false);
		expect(constantTimeEqual("abc", "xbc")).toBe(false);
		expect(constantTimeEqual("abc", "abcd")).toBe(false);
		expect(constantTimeEqual("abcd", "abc")).toBe(false);
		expect(constantTimeEqual("", "a")).toBe(false);
		expect(constantTimeEqual("a\u0000", "a")).toBe(false);
	});

	it("treats input longer than the cap as unequal", () => {
		const long = "a".repeat(257);
		expect(constantTimeEqual(long, long)).toBe(false);
		expect(constantTimeEqual(long, long, { maxLength: 300 })).toBe(true);
		expect(constantTimeEqual("a".repeat(256), "a".repeat(256))).toBe(true);
	});
});

describe("toHex", () => {
	it("pads every byte to two digits", () => {
		expect(toHex([0, 1, 15, 16, 255])).toBe("00010f10ff");
		expect(toHex(new Uint8Array([10, 11]))).toBe("0a0b");
		expect(toHex([])).toBe("");
	});
});

describe("sha256Hex", () => {
	const abc =
		"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

	it("hashes a string", async () => {
		expect(await sha256Hex("abc")).toBe(abc);
	});

	it("hashes bytes, including a view into a larger buffer", async () => {
		const buffer = new Uint8Array([0, 97, 98, 99, 0]);
		expect(await sha256Hex(buffer.subarray(1, 4))).toBe(abc);
	});
});

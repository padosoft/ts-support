import { describe, expect, test } from "bun:test";
import { toError } from "../../src/lib/errors";

describe("toError", () => {
	test("keeps an Error as it is", () => {
		const error = new TypeError("wrong type");
		expect(toError(error)).toBe(error);
	});

	test("wraps anything else, with its text as the message", () => {
		expect(toError("refused").message).toBe("refused");
		expect(toError(undefined)).toBeInstanceOf(Error);
	});
});

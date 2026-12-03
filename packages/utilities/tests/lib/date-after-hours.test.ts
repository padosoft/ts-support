import { describe, expect, it } from "bun:test";
import { dateAfterHours } from "../../src/lib/dates";

describe("dateAfterHours", () => {
	it("adds elapsed hours without changing the given date", () => {
		const from = new Date("2026-03-29T00:30:00.000Z");
		expect(dateAfterHours(2, from).toISOString()).toBe(
			"2026-03-29T02:30:00.000Z",
		);
		expect(from.toISOString()).toBe("2026-03-29T00:30:00.000Z");
	});

	it("accepts fractions and negative values", () => {
		const from = new Date(0);
		expect(dateAfterHours(0.5, from).getTime()).toBe(1_800_000);
		expect(dateAfterHours(-1, from).getTime()).toBe(-3_600_000);
	});

	it("counts from now by default", () => {
		const before = Date.now();
		const result = dateAfterHours(1).getTime();
		expect(result).toBeGreaterThanOrEqual(before + 3_600_000);
		expect(result).toBeLessThanOrEqual(Date.now() + 3_600_000);
	});
});

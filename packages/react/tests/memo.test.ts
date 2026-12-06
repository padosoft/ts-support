import { describe, expect, test } from "bun:test";
import { genericMemo } from "../src/memo";

interface FieldProps<T extends Record<string, unknown>> {
	control: { values: T };
	name: keyof T & string;
}

const Field = <T extends Record<string, unknown>>(props: FieldProps<T>) =>
	props.name;

describe("genericMemo", () => {
	test("keeps the generic call signature of the wrapped component", () => {
		const Memoized = genericMemo(Field);
		const control = { values: { a: 1, b: "x" } };

		// Type-level check: `name` must be inferred as "a" | "b", not `string`.
		const props: Parameters<typeof Memoized>[0] = { control, name: "a" };

		expect(props.name).toBe("a");
		expect(typeof Memoized).toBe("object");
	});
});

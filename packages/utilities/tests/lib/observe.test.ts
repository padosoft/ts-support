import { describe, expect, test } from "bun:test";
import {
	type OperationObserver,
	startObservation,
} from "../../src/lib/observe";

describe("startObservation", () => {
	test("calls the observer at the start and gives it the result", () => {
		const events: unknown[] = [];
		const observer: OperationObserver<[string, number], string> = (
			name,
			attempt,
		) => {
			events.push(["start", name, attempt]);
			return (result) => events.push(["end", result]);
		};

		const finish = startObservation(observer, "upload", 2);
		expect(events).toEqual([["start", "upload", 2]]);
		expect(finish("ok")).toBe("ok");
		expect(events.at(-1)).toEqual(["end", "ok"]);
	});

	test("returns the result without an observer, or with one that ignores the end", () => {
		expect(startObservation<[], number>(undefined)(1)).toBe(1);
		expect(startObservation<[], number>(() => undefined)(2)).toBe(2);
	});

	test("drops whatever the observer throws", () => {
		const atStart: OperationObserver<[], number> = () => {
			throw new Error("tracing is broken");
		};
		const atEnd: OperationObserver<[], number> = () => () => {
			throw new Error("tracing is broken");
		};
		expect(startObservation(atStart)(3)).toBe(3);
		expect(startObservation(atEnd)(4)).toBe(4);
	});
});

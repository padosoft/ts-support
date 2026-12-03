import { describe, expect, test } from "bun:test";
import { singleFlight } from "../../src/lib/promise";

const deferred = () => {
	let resolve: (value: string) => void = () => {};
	let reject: (error: Error) => void = () => {};
	const promise = new Promise<string>((done, fail) => {
		resolve = done;
		reject = fail;
	});
	return { promise, resolve, reject };
};

describe("singleFlight", () => {
	test("calls made during a run share it, and its first arguments", async () => {
		const pending = deferred();
		const calls: string[] = [];
		const run = singleFlight((name: string) => {
			calls.push(name);
			return pending.promise;
		});

		const first = run("a");
		const second = run("b");
		pending.resolve("done");

		expect(second).toBe(first);
		expect(await second).toBe("done");
		expect(calls).toEqual(["a"]);
	});

	test("starts again once the run is over, also after a failure", async () => {
		let runs = 0;
		const run = singleFlight(async () => {
			runs += 1;
			if (runs === 1) throw new Error("connection lost");
			return runs;
		});

		await expect(run()).rejects.toThrow("connection lost");
		expect(await run()).toBe(2);
		expect(await run()).toBe(3);
	});
});

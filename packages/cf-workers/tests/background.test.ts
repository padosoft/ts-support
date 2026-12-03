import { describe, expect, it } from "bun:test";
import { logger } from "@padosoft/logger/shared";
import { runInBackground } from "../src/background";

const context = (): {
	waitUntil(promise: Promise<unknown>): void;
	promises: Promise<unknown>[];
} => {
	const promises: Promise<unknown>[] = [];
	return { promises, waitUntil: (promise) => void promises.push(promise) };
};

const recorder = (): { warn(...args: unknown[]): void; lines: string[] } => {
	const lines: string[] = [];
	return { lines, warn: (...args) => void lines.push(args.join(" ")) };
};

describe("runInBackground", () => {
	it("starts the work at once and hands it to waitUntil", async () => {
		const ctx = context();
		let started = false;
		let done = false;
		runInBackground(ctx, "write", async () => {
			started = true;
			await Promise.resolve();
			done = true;
		});
		expect(started).toBe(true);
		expect(ctx.promises).toHaveLength(1);
		await ctx.promises[0];
		expect(done).toBe(true);
	});

	it("returns without waiting for work that never ends", () => {
		const ctx = context();
		runInBackground(ctx, "stuck", () => new Promise(() => {}));
		expect(ctx.promises).toHaveLength(1);
	});

	it("logs a rejection and never lets it out", async () => {
		const ctx = context();
		const log = recorder();
		runInBackground(
			ctx,
			"write",
			() => Promise.reject(new TypeError("x".repeat(500))),
			log,
		);
		await expect(ctx.promises[0]).resolves.toBeUndefined();
		expect(log.lines).toHaveLength(1);
		expect(log.lines[0]).toContain("write");
		expect(log.lines[0]).toContain("TypeError");
		expect((log.lines[0] ?? "").length).toBeLessThan(220);
	});

	it("treats a synchronous throw like any other error", async () => {
		const ctx = context();
		const log = recorder();
		runInBackground(
			ctx,
			"write",
			() => {
				throw "not an error object";
			},
			log,
		);
		await expect(ctx.promises[0]).resolves.toBeUndefined();
		expect(log.lines[0]).toContain("write");
	});

	it("works without a context, or with one that refuses the promise", async () => {
		const log = recorder();
		const refusing = {
			waitUntil: (): void => {
				throw new Error("context closed");
			},
		};
		for (const ctx of [undefined, refusing]) {
			expect(() =>
				runInBackground(ctx, "write", () => Promise.reject(new Error()), log),
			).not.toThrow();
		}
		await Bun.sleep(0);
		expect(log.lines).toHaveLength(2);
	});

	it("falls back to the console while the shared logger has no transport", async () => {
		const original = console.warn;
		const lines: unknown[] = [];
		console.warn = (...args: unknown[]): void => void lines.push(args[0]);
		try {
			expect(logger.transports).toHaveLength(0);
			const ctx = context();
			runInBackground(ctx, "orphan", () => Promise.reject(new Error("boom")));
			await ctx.promises[0];
		} finally {
			console.warn = original;
		}
		expect(String(lines[0])).toContain("orphan");
	});
});

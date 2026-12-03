import { describe, expect, it } from "bun:test";
import {
	isUpstreamFailure,
	kvSwrGet,
	kvSwrPut,
	UpstreamFailureError,
	withSwr,
} from "../src/kv-swr";

const memoryKv = () => {
	const values = new Map<string, string>();
	const expirations = new Map<string, number | undefined>();
	return {
		values,
		expirations,
		get: async (key: string): Promise<string | null> => values.get(key) ?? null,
		put: async (
			key: string,
			value: string,
			options?: { expiration?: number },
		): Promise<void> => {
			values.set(key, value);
			expirations.set(key, options?.expiration);
		},
		delete: async (key: string): Promise<void> => {
			values.delete(key);
		},
	};
};

const context = () => {
	const promises: Promise<unknown>[] = [];
	return {
		promises,
		waitUntil: (promise: Promise<unknown>): void => void promises.push(promise),
		settle: async (): Promise<void> => void (await Promise.all(promises)),
	};
};

const silent = { warn: (): void => {} };

const setup = () => {
	const kv = memoryKv();
	const ctx = context();
	const call = <T>(
		load: () => Promise<T | null>,
		extra: { waiterDeadlineMs?: number; key?: string } = {},
	): Promise<T | null> =>
		withSwr<T>({
			kv,
			ctx,
			key: "item",
			softTtlSeconds: 60,
			logger: silent,
			load,
			...extra,
		});
	return { kv, ctx, call };
};

const nowSeconds = (): number => Math.floor(Date.now() / 1000);

const staleEntry = (data: unknown): string =>
	JSON.stringify({ _swr: 1, d: data, s: nowSeconds() - 1 });

const never = <T>(): Promise<T> => new Promise<T>(() => {});

describe("stored format", () => {
	it("writes the envelope with the soft expiry, and the hard one on KV", async () => {
		const kv = memoryKv();
		const before = nowSeconds();
		await kvSwrPut(kv, "item", { n: 1 }, { softTtlSeconds: 60 });
		const stored = JSON.parse(kv.values.get("item") ?? "");
		expect(stored).toEqual({ _swr: 1, d: { n: 1 }, s: stored.s });
		expect(stored.s - before).toBeWithin(60, 62);
		expect((kv.expirations.get("item") ?? 0) - before).toBeWithin(
			86_400,
			86_402,
		);
	});

	it("takes a custom hard expiry", async () => {
		const kv = memoryKv();
		const before = nowSeconds();
		await kvSwrPut(kv, "item", 1, { softTtlSeconds: 60, hardTtlSeconds: 600 });
		expect((kv.expirations.get("item") ?? 0) - before).toBeWithin(600, 602);
	});

	it("reads fresh, stale, plain and broken values", async () => {
		const kv = memoryKv();
		await kvSwrPut(kv, "fresh", "a", { softTtlSeconds: 60 });
		kv.values.set("stale", staleEntry("b"));
		kv.values.set("plain", '{"n":1}');
		kv.values.set("broken", "{");
		expect(await kvSwrGet(kv, "fresh")).toEqual({ data: "a", isStale: false });
		expect(await kvSwrGet(kv, "stale")).toEqual({ data: "b", isStale: true });
		expect(await kvSwrGet(kv, "plain")).toEqual({
			data: { n: 1 },
			isStale: false,
		});
		expect(await kvSwrGet(kv, "broken")).toBeNull();
		expect(await kvSwrGet(kv, "absent")).toBeNull();
	});
});

describe("withSwr on a miss", () => {
	it("returns what it loaded and stores it in the background", async () => {
		const { kv, ctx, call } = setup();
		expect(await call(async () => "value")).toBe("value");
		await ctx.settle();
		expect(await kvSwrGet(kv, "item")).toEqual({
			data: "value",
			isStale: false,
		});
	});

	it.each([null, undefined])(
		"stores nothing when the loader returns %p",
		async (missing) => {
			const { kv, ctx, call } = setup();
			expect(await call(async () => missing as null)).toBeNull();
			await ctx.settle();
			expect(kv.values.size).toBe(0);
		},
	);

	it("throws whatever the loader throws: an error is never a 'not found'", async () => {
		const { call } = setup();
		const upstream = new UpstreamFailureError("list", 503, 5);
		await expect(call(() => Promise.reject(upstream))).rejects.toBe(upstream);
		await expect(
			call(() => Promise.reject(new TypeError("network"))),
		).rejects.toThrow("network");
	});

	it("loads again after a loader that threw synchronously", async () => {
		const { call } = setup();
		await expect(
			call(() => {
				throw new Error("sync");
			}),
		).rejects.toThrow("sync");
		expect(await call(async () => "recovered")).toBe("recovered");
	});

	it("does not wait for the write, and a failed write still returns the data", async () => {
		const { kv, ctx, call } = setup();
		kv.put = () => never<void>();
		expect(await call(async () => "value")).toBe("value");
		kv.put = () => Promise.reject(new Error("429"));
		expect(await call(async () => "other", { key: "second" })).toBe("other");
		expect(ctx.promises).toHaveLength(2);
		await expect(ctx.promises[1]).resolves.toBeUndefined();
	});

	it("loads once for concurrent requests", async () => {
		const { call } = setup();
		let loads = 0;
		const load = async (): Promise<string> => {
			loads++;
			await Bun.sleep(5);
			return "value";
		};
		expect(await Promise.all([call(load), call(load), call(load)])).toEqual([
			"value",
			"value",
			"value",
		]);
		expect(loads).toBe(1);
	});

	it("keeps two stores with the same key apart", async () => {
		const first = setup();
		const second = setup();
		const results = await Promise.all([
			first.call(async () => {
				await Bun.sleep(5);
				return "first";
			}),
			second.call(async () => "second"),
		]);
		expect(results).toEqual(["first", "second"]);
	});

	it("lets a waiter load on its own when the first load never settles", async () => {
		const { call } = setup();
		void call(() => never<string>(), { waiterDeadlineMs: 10 });
		await Bun.sleep(0);
		expect(await call(async () => "own", { waiterDeadlineMs: 10 })).toBe("own");
		expect(
			await call(async () => "next", { waiterDeadlineMs: 10 }),
		).toBeDefined();
	});

	it("lets a waiter load on its own when the first load failed oddly", async () => {
		const { call } = setup();
		const first = call(async () => {
			await Bun.sleep(5);
			throw new Error("request aborted");
		});
		const second = call(async () => "own");
		await expect(first).rejects.toThrow("request aborted");
		expect(await second).toBe("own");
	});

	it("retries a shared load that failed oddly once for all its waiters", async () => {
		const { call } = setup();
		let loads = 0;
		const load = async (): Promise<string> => {
			loads++;
			await Bun.sleep(5);
			throw new TypeError("fetch failed");
		};
		const results = await Promise.allSettled(
			Array.from({ length: 20 }, () => call(load)),
		);
		expect(
			results.filter((result) => result.status === "rejected"),
		).toHaveLength(20);
		expect(loads).toBe(2);
	});

	it("starts one new load for all the waiters when the shared one is too slow", async () => {
		const { call } = setup();
		let loads = 0;
		const load = (): Promise<string> => {
			loads++;
			return loads === 1 ? never<string>() : Bun.sleep(5).then(() => "second");
		};
		const extra = { waiterDeadlineMs: 30 };
		void call(load, extra);
		await Bun.sleep(0);
		const waiters = Array.from({ length: 20 }, () => call(load, extra));
		expect(new Set(await Promise.all(waiters))).toEqual(new Set(["second"]));
		expect(loads).toBe(2);
	});

	it("loads on its own when the new shared load never settles either", async () => {
		const { call } = setup();
		let loads = 0;
		const load = (): Promise<string> => {
			loads++;
			return loads < 3 ? never<string>() : Promise.resolve("third");
		};
		const extra = { waiterDeadlineMs: 10 };
		void call(load, extra);
		await Bun.sleep(0);
		void call(load, extra);
		expect(await call(load, extra)).toBe("third");
	});

	it("shares an upstream failure with the waiters, without a second load", async () => {
		const { call } = setup();
		let loads = 0;
		const load = async (): Promise<string> => {
			loads++;
			await Bun.sleep(5);
			throw new UpstreamFailureError("list", 429);
		};
		const results = await Promise.allSettled([call(load), call(load)]);
		expect(results.map((result) => result.status)).toEqual([
			"rejected",
			"rejected",
		]);
		expect(loads).toBe(1);
	});
});

describe("withSwr on a hit", () => {
	it("does not load while the entry is fresh", async () => {
		const { kv, ctx, call } = setup();
		await kvSwrPut(kv, "item", "cached", { softTtlSeconds: 60 });
		expect(await call<string>(() => Promise.reject(new Error("unused")))).toBe(
			"cached",
		);
		expect(ctx.promises).toHaveLength(0);
	});

	it("serves a stale entry at once and refreshes it", async () => {
		const { kv, ctx, call } = setup();
		kv.values.set("item", staleEntry("old"));
		expect(await call(async () => "new")).toBe("old");
		await ctx.settle();
		expect((await kvSwrGet(kv, "item"))?.data).toBe("new");
	});

	it("deletes a stale entry that no longer exists upstream", async () => {
		const { kv, ctx, call } = setup();
		kv.values.set("item", staleEntry("old"));
		expect(await call<string>(async () => null)).toBe("old");
		await ctx.settle();
		expect(kv.values.has("item")).toBe(false);
	});

	it.each([new UpstreamFailureError("list", 503), new TypeError("network")])(
		"keeps the stale entry when refreshing fails with %p",
		async (error) => {
			const { kv, ctx, call } = setup();
			const entry = staleEntry("old");
			kv.values.set("item", entry);
			expect(await call<string>(() => Promise.reject(error))).toBe("old");
			await ctx.settle();
			expect(kv.values.get("item")).toBe(entry);
		},
	);

	it("refreshes once at a time", async () => {
		const { kv, ctx, call } = setup();
		kv.values.set("item", staleEntry("old"));
		let loads = 0;
		const load = async (): Promise<string> => {
			loads++;
			await Bun.sleep(5);
			return "new";
		};
		await Promise.all([call(load), call(load)]);
		await ctx.settle();
		expect(loads).toBe(1);
	});

	it("is not blocked for ever by a refresh that never settles", async () => {
		const { kv, call } = setup();
		kv.values.set("item", staleEntry("old"));
		await call(() => never<string>(), { waiterDeadlineMs: 10 });
		await Bun.sleep(20);
		let loaded = false;
		await call(
			async () => {
				loaded = true;
				return "new";
			},
			{ waiterDeadlineMs: 10 },
		);
		expect(loaded).toBe(true);
	});
});

describe("UpstreamFailureError", () => {
	it("carries the status and the retry delay", () => {
		const error = new UpstreamFailureError("list", 429, 30);
		expect(error.status).toBe(429);
		expect(error.retryAfterSeconds).toBe(30);
		expect(error.message).toBe("list: upstream failure HTTP 429");
		expect(new UpstreamFailureError("list", 0).retryAfterSeconds).toBeNull();
		expect(isUpstreamFailure(error)).toBe(true);
		expect(isUpstreamFailure(new Error("x"))).toBe(false);
	});
});

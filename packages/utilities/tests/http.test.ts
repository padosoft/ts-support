import { describe, expect, test } from "bun:test";
import {
	createFetch,
	HttpError,
	isConnectionLost,
	isFetchCancellation,
	isNetworkFailure,
	parseRetryAfter,
	toHttpError,
} from "../src/lib/http";

const URL = "https://example.test/";

/** A `fetch` that answers with each of `answers` in turn. */
const script = (...answers: (Response | Error)[]) => {
	const calls: string[] = [];
	const fetch = (async (_input: unknown, init?: RequestInit) => {
		calls.push(init?.method ?? "GET");
		const answer = answers[calls.length - 1];
		if (answer instanceof Response) return answer;
		throw answer;
	}) as typeof globalThis.fetch;
	return { fetch, calls };
};

/** Never answers, and fails like `fetch` does when aborted. */
const hang = ((_input: unknown, init?: RequestInit) =>
	new Promise((_, reject) => {
		init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
	})) as typeof globalThis.fetch;

const lost = new Error("fetch failed: The network connection was lost.");
const busy = () =>
	new Response("", { status: 503, headers: { "retry-after": "0" } });

describe("createFetch", () => {
	test("aborts a request that never answers", async () => {
		const error = await createFetch({ timeoutMs: 5, fetch: hang })(URL).catch(
			(e: unknown) => e,
		);
		expect(isFetchCancellation(error)).toBe(true);
	});

	test("keeps the caller's own signal", async () => {
		const controller = new AbortController();
		const pending = createFetch({ fetch: hang })(URL, {
			signal: controller.signal,
		});
		controller.abort();
		expect(isFetchCancellation(await pending.catch((e: unknown) => e))).toBe(
			true,
		);
	});

	test("repeats a safe request once when the socket dropped", async () => {
		const { fetch, calls } = script(lost, new Response("ok"));
		expect((await createFetch({ fetch })(URL)).status).toBe(200);
		expect(calls).toHaveLength(2);
		const twice = script(lost, lost, new Response("ok"));
		await expect(createFetch({ fetch: twice.fetch })(URL)).rejects.toBe(lost);
	});

	test("never repeats a POST", async () => {
		const dropped = script(lost, new Response("ok"));
		await expect(
			createFetch({ fetch: dropped.fetch })(URL, { method: "POST" }),
		).rejects.toBe(lost);
		const refused = script(busy(), new Response("ok"));
		const response = await createFetch({ fetch: refused.fetch, retries: 2 })(
			URL,
			{ method: "POST" },
		);
		expect(response.status).toBe(503);
		expect(refused.calls).toHaveLength(1);
	});

	test("retries temporary statuses only when asked, up to the limit", async () => {
		const off = script(busy(), new Response("ok"));
		expect((await createFetch({ fetch: off.fetch })(URL)).status).toBe(503);
		const on = script(busy(), busy(), busy());
		const response = await createFetch({ fetch: on.fetch, retries: 2 })(URL);
		expect(response.status).toBe(503);
		expect(on.calls).toHaveLength(3);
	});

	test("returns the response rather than waiting too long", async () => {
		const { fetch, calls } = script(
			new Response("", { status: 429, headers: { "retry-after": "3600" } }),
		);
		expect((await createFetch({ fetch, retries: 1 })(URL)).status).toBe(429);
		expect(calls).toHaveLength(1);
	});
});

describe("errors", () => {
	test("classifies what each runtime throws", () => {
		expect(isNetworkFailure(new TypeError("Network request failed"))).toBe(
			true,
		);
		expect(isNetworkFailure(new TypeError("x is not a function"))).toBe(false);
		expect(isConnectionLost(lost)).toBe(true);
		expect(
			isFetchCancellation(
				new Error("fetch failed: Fetch request has been canceled"),
			),
		).toBe(true);
	});

	test("reads Retry-After as seconds or a date", () => {
		const now = Date.parse("2026-12-27T10:00:00Z");
		expect(parseRetryAfter("2", now)).toBe(2000);
		expect(parseRetryAfter("Sun, 27 Dec 2026 10:00:05 GMT", now)).toBe(5000);
		expect(parseRetryAfter("1.5", now)).toBeUndefined();
		expect(parseRetryAfter(null, now)).toBeUndefined();
	});

	test("reads RFC 9457 problem details and keeps the body readable", async () => {
		const response = new Response(
			JSON.stringify({ title: "No stock", status: "422", sku: "A1" }),
			{
				status: 422,
				headers: { "content-type": "application/problem+json; charset=utf-8" },
			},
		);
		const error = await toHttpError(response);
		expect(error).toBeInstanceOf(HttpError);
		expect(error.message).toBe("No stock");
		expect(error.problem).toEqual({
			type: "about:blank",
			title: "No stock",
			sku: "A1",
		});
		expect(response.bodyUsed).toBe(false);
	});

	test("has no problem details for any other body", async () => {
		const error = await toHttpError(new Response("<html>", { status: 500 }));
		expect(error.problem).toBeUndefined();
		expect(error.message).toBe("HTTP 500");
	});
});

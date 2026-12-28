import { describe, expect, test } from "bun:test";

import {
	canonicalWebhookUrl,
	createEvent,
	createHmacKey,
	createKeySet,
	createMemoryInbox,
	createWebhookReceiver,
	DEFAULT_RETRY_POLICY,
	type DeliverOptions,
	type DeliveryState,
	deliverEvent,
	nextAttemptAt,
} from "../../src/events/index";

import { noteSaved } from "./example";

const signer = await createHmacKey("k1", new Uint8Array(32).fill(7));
const event = await createEvent(noteSaved, {
	data: { id: "a", title: "T" },
	params: { workspace: "w" },
});
const start = new Date("2026-12-27T10:00:00Z");

const deliver = (change: Partial<DeliverOptions> = {}) =>
	deliverEvent({
		checkTarget: () => true,
		event,
		fetch: () => Promise.resolve(new Response(null, { status: 204 })),
		now: () => start,
		signer,
		url: "https://hooks.example.com/x",
		...change,
	});
const answer = (
	status: number,
	init: ResponseInit = {},
	body: string | null = null,
) => ({
	fetch: () => Promise.resolve(new Response(body, { ...init, status })),
});
const wait = (result: { readonly nextAttemptAt?: string }) =>
	result.nextAttemptAt &&
	(Date.parse(result.nextAttemptAt) - start.getTime()) / 1000;

describe("sender", () => {
	test("what it sends is accepted by the receiver", async () => {
		const receive = createWebhookReceiver({
			events: [noteSaved],
			handlers: { "com.example.note.saved.v1": () => undefined },
			inbox: createMemoryInbox(),
			allowedSources: "any",
			keys: createKeySet([signer]),
			url: "https://hooks.example.com?q=a%20b&q='c'",
			now: () => start.getTime(),
			onError: () => undefined,
		});
		let sent: Request | undefined;
		const result = await deliver({
			fetch: (request) => {
				sent = request.clone();
				return receive(request);
			},
			url: "HTTPS://Hooks.Example.com:443?q=a%20b&q='c'",
		});
		expect(result).toMatchObject({
			disableEndpoint: false,
			outcome: "delivered",
			responseStatus: 204,
			status: "delivered",
		});
		expect(result.nextAttemptAt).toBeUndefined();
		expect(sent?.url).toBe("https://hooks.example.com/?q=a%20b&q=%27c%27");
		expect(sent?.redirect).toBe("manual");
	});

	test("waits by the schedule, then gives up", async () => {
		let state: DeliveryState | undefined;
		const waits: number[] = [];
		let now = start;
		for (let attempt = 0; attempt < 20; attempt += 1) {
			const result = await deliver({ ...answer(500), now: () => now, state });
			state = result.state;
			if (!result.nextAttemptAt) {
				expect(result.status).toBe("failed");
				break;
			}
			const next = new Date(result.nextAttemptAt);
			waits.push((next.getTime() - now.getTime()) / 1000);
			now = next;
		}
		expect(waits.slice(0, 8)).toEqual([
			60, 300, 900, 3600, 10_800, 21_600, 43_200, 43_200,
		]);
		expect(now.getTime() - start.getTime()).toBe(259_200_000);
	});

	test("reads each answer", async () => {
		expect(await deliver(answer(410))).toMatchObject({
			disableEndpoint: true,
			outcome: "gone",
			status: "failed",
		});
		for (const status of [429, 503]) {
			const result = await deliver(
				answer(status, { headers: { "retry-after": "120" } }),
			);
			expect([result.outcome, wait(result)]).toEqual(["throttled", 120]);
		}
		const date = await deliver(
			answer(429, {
				headers: { "retry-after": "Sun, 27 Dec 2026 10:10:00 GMT" },
			}),
		);
		expect(wait(date)).toBe(600);
		for (const status of [301, 400, 404, 422]) {
			expect((await deliver(answer(status))).outcome).toBe("rejected");
		}
		const last = await deliver({
			...answer(400),
			state: {
				attempts: 3,
				clientErrors: 3,
				firstAttemptAt: start.toISOString(),
			},
		});
		expect(last.status).toBe("failed");
	});

	test("retries 401 for 24 hours only", async () => {
		const early = await deliver({
			...answer(401),
			state: {
				attempts: 9,
				clientErrors: 0,
				firstAttemptAt: new Date(start.getTime() - 80_000_000).toISOString(),
				unauthorizedSince: new Date(start.getTime() - 80_000_000).toISOString(),
			},
		});
		expect([early.outcome, wait(early)]).toEqual(["unauthorized", 6400]);
		expect(
			nextAttemptAt(
				"unauthorized",
				{
					attempts: 10,
					clientErrors: 0,
					firstAttemptAt: start.toISOString(),
					unauthorizedSince: start.toISOString(),
				},
				{ now: new Date(start.getTime() + 86_400_000) },
			),
		).toBeUndefined();
	});

	test("shows a short escaped extract of a failed answer", async () => {
		const result = await deliver(
			answer(500, {}, `<b a='1'>\n\u0007${"x".repeat(9000)}`),
		);
		expect(result.extract).toStartWith("&lt;b a=&#039;1&#039;&gt; xxx");
		expect(result.extract?.replaceAll(/&[#a-z0-9]+;/gu, "_")).toHaveLength(199);
	});

	test("reports no answer, a timeout and its own failure, without messages", async () => {
		const down = await deliver({
			fetch: () => Promise.reject(new TypeError("secret in here")),
		});
		expect(down).toMatchObject({ error: "TypeError", outcome: "no_answer" });
		expect(JSON.stringify(down)).not.toContain("secret");
		const slow = await deliver({
			fetch: () => new Promise<Response>(() => undefined),
			timeoutMs: 5,
		});
		expect(slow).toMatchObject({ error: "TimeoutError", outcome: "no_answer" });
		const broken = await deliver({
			signer: { ...signer, sign: () => Promise.reject(new Error("key")) },
		});
		expect(broken).toMatchObject({
			outcome: "internal_error",
			status: "pending",
		});
	});

	test("does not call an address that is refused", async () => {
		let called = false;
		const fetchIt = () => {
			called = true;
			return Promise.resolve(new Response());
		};
		for (const change of [
			{ url: "http://hooks.example.com/" },
			{ url: "https://user@hooks.example.com/" },
			{ checkTarget: () => false },
		]) {
			expect((await deliver({ ...change, fetch: fetchIt })).outcome).toBe(
				"unsafe_target",
			);
		}
		expect(called).toBe(false);
	});

	test.each([
		["https://Example.COM", "https://example.com/"],
		["https://example.com:443/a?", "https://example.com/a"],
		[
			"https://example.com:8443/a/%7e?b=2&a=1",
			"https://example.com:8443/a/%7e?b=2&a=1",
		],
		["https://[2001:DB8:0::1]/x", "https://[2001:db8::1]/x"],
		["https://93.184.216.34/", "https://93.184.216.34/"],
		["https://2130706433/", undefined],
		["https://0x7f.1/", undefined],
		["https://127.000.0.1/", undefined],
		["https://example.com./", undefined],
		["https://localhost/", undefined],
		["https://example.com/a#b", undefined],
		["https://exämple.com/", undefined],
		["https://example.com:0/", undefined],
		["ftp://example.com/", undefined],
	])("writes %s as %s", (url, expected) => {
		expect(canonicalWebhookUrl(url)).toBe(expected);
	});

	test("allows http for development when asked", () => {
		expect(
			canonicalWebhookUrl("http://localhost:80/a", { allowHttp: true }),
		).toBe("http://localhost/a");
	});
});

describe("state kept between attempts", () => {
	test("is plain JSON and can be given back as read", async () => {
		const first = await deliver(answer(500));
		const saved = JSON.parse(JSON.stringify(first));
		expect(saved).toEqual(first);
		expect(saved.state.firstAttemptAt).toBe("2026-12-27T10:00:00.000Z");
		expect(saved.nextAttemptAt).toBe("2026-12-27T10:01:00.000Z");
		const second = await deliver({ ...answer(500), state: saved.state });
		expect(second.state).toEqual({ ...saved.state, attempts: 2 });
	});

	test.each([
		{ firstAttemptAt: "yesterday" },
		{ firstAttemptAt: 1_798_365_600_000 },
		{ firstAttemptAt: undefined },
		{ attempts: "1" },
		{ attempts: -1 },
		{ clientErrors: 1.5 },
	])("is checked before anything is sent: %j", async (change) => {
		let sent = 0;
		const state = {
			attempts: 1,
			clientErrors: 0,
			firstAttemptAt: "2026-12-27T10:00:00.000Z",
			...change,
		} as DeliveryState;
		const attempt = deliver({
			fetch: () => {
				sent += 1;
				return Promise.resolve(new Response());
			},
			state,
		});
		await expect(attempt).rejects.toThrow("state");
		expect(sent).toBe(0);
	});

	test("a policy that gives no time is refused before anything is sent", async () => {
		let sent = 0;
		const attempt = deliver({
			fetch: () => {
				sent += 1;
				return Promise.resolve(new Response(null, { status: 500 }));
			},
			policy: { ...DEFAULT_RETRY_POLICY, backoffSeconds: [Number.NaN] },
		});
		await expect(attempt).rejects.toThrow("policy");
		expect(sent).toBe(0);
	});

	test("waits for a Retry-After date in each form of RFC 9110", async () => {
		for (const date of [
			"Sun, 27 Dec 2026 10:10:00 GMT",
			"Sunday, 27-Dec-26 10:10:00 GMT",
			"Sun Dec 27 10:10:00 2026",
		]) {
			const result = await deliver(
				answer(503, { headers: { "retry-after": date } }),
			);
			expect(result.nextAttemptAt).toBe("2026-12-27T10:10:00.000Z");
		}
	});
});

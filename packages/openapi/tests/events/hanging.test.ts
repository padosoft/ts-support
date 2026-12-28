import { describe, expect, test } from "bun:test";

import {
	BATCH_MEDIA_TYPE,
	createHmacKey,
	createKeySet,
	createMemoryInbox,
	createRemoteKeySet,
	createWebhookReceiver,
	EVENT_MEDIA_TYPE,
	type KeyResolver,
	signRequest,
} from "../../src/events/index";
import { noteSaved } from "./example";

const URL_ = "https://app.example/h";
const secret = (byte: number) => new Uint8Array(32).fill(byte);
const mine = await createHmacKey("b-key", secret(2));
const stranger = await createHmacKey("who", secret(3));

const event = (source: string, id = "1") => ({
	data: { id: "a", title: "T" },
	id,
	source,
	specversion: "1.0",
	type: noteSaved.wireType,
});

const delivery = async (
	body: unknown,
	{ media = EVENT_MEDIA_TYPE as string, signer = mine } = {},
) => {
	const text = typeof body === "string" ? body : JSON.stringify(body);
	const headers = await signRequest({
		body: new TextEncoder().encode(text),
		contentType: media,
		method: "POST",
		signer,
		targetUri: URL_,
	});
	return new Request(URL_, {
		body: text,
		headers: { ...headers },
		method: "POST",
	});
};

/** A key host that never answers. */
const hanging = () => {
	const state = { fetched: 0 };
	const keys = createRemoteKeySet({
		fetch: (request) => {
			state.fetched += 1;
			return new Promise((_resolve, reject) => {
				request.signal.addEventListener("abort", () => reject(new Error("no")));
			});
		},
		timeoutMs: 300,
		url: "https://a.invalid/jwks",
	});
	return { keys, state };
};

const handled: string[] = [];
const reasons: unknown[] = [];

/** Each sender may use the source named after it. */
const receiver = (senders: Record<string, KeyResolver>) => {
	handled.length = 0;
	reasons.length = 0;
	return createWebhookReceiver({
		events: [noteSaved],
		handlers: {
			"com.example.note.saved.v1": ({ sender }) => {
				handled.push(sender);
			},
		},
		inbox: createMemoryInbox(),
		onError: (error) => {
			throw error;
		},
		onRejected: (rejection) => {
			reasons.push("reason" in rejection ? rejection.reason : rejection.status);
		},
		senders: Object.fromEntries(
			Object.entries(senders).map(([name, keys]) => [
				name,
				{
					allowedSources: [`urn:${name}`],
					keys,
					types: [noteSaved.wireType],
				},
			]),
		),
		url: [URL_, `${URL_}/other`],
	});
};

describe("the source names the sender", () => {
	test("a copied public key does not move an event to another sender", async () => {
		const receive = receiver({
			mallory: createKeySet([mine]),
			b: createKeySet([mine]),
		});
		const request = await delivery(event("urn:b"));
		expect((await receive(request.clone())).status).toBe(204);
		expect((await receive(request)).status).toBe(204);
		expect(handled).toEqual(["b"]);
	});

	test("no key host of another sender is asked", async () => {
		const other = hanging();
		const receive = receiver({ a: other.keys, b: createKeySet([mine]) });
		const started = performance.now();
		expect((await receive(await delivery(event("urn:b")))).status).toBe(204);
		const forged = await delivery(event("urn:b"), { signer: stranger });
		expect((await receive(forged)).status).toBe(401);
		expect(performance.now() - started).toBeLessThan(150);
		expect(other.state.fetched).toBe(0);
	});

	test.each([
		["an unknown source", event("urn:nobody"), "source_unknown"],
		["a body that is not JSON", "{", "body_unreadable"],
		["no source", { id: "1" }, "body_unreadable"],
		["a source that is no text", { source: ["urn:b"] }, "body_unreadable"],
		["nesting over the limit", `${"[".repeat(100_000)}`, "body_unreadable"],
		["an empty batch", [], "body_unreadable"],
		[
			"a batch of two senders",
			[event("urn:a"), event("urn:b", "2")],
			"sources_of_several_senders",
		],
	])("%s is answered like a bad signature", async (_name, body, reason) => {
		const receive = receiver({
			a: createKeySet([mine]),
			b: createKeySet([mine]),
		});
		const media = Array.isArray(body) ? BATCH_MEDIA_TYPE : EVENT_MEDIA_TYPE;
		const bad = await receive(
			await delivery(event("urn:b"), { signer: stranger }),
		);
		const found = await receive(await delivery(body, { media }));
		expect(found.status).toBe(401);
		expect(await found.text()).toBe(await bad.text());
		expect([...found.headers]).toEqual([...bad.headers]);
		expect(reasons).toEqual(["unknown_key", reason]);
		expect(handled).toEqual([]);
	});

	test("a batch of one sender is taken", async () => {
		const receive = receiver({
			a: createKeySet([mine]),
			b: createKeySet([mine]),
		});
		const body = [event("urn:b"), event("urn:b", "2")];
		const found = await receive(
			await delivery(body, { media: BATCH_MEDIA_TYPE }),
		);
		expect(found.status).toBe(204);
		expect(handled).toEqual(["b", "b"]);
	});

	test("of a name written twice the one that was looked at counts", async () => {
		const receive = receiver({
			a: createKeySet([stranger]),
			b: createKeySet([mine]),
		});
		const body = JSON.stringify(event("urn:b")).replace(
			'"source"',
			'"source":"urn:a","source"',
		);
		expect((await receive(await delivery(body))).status).toBe(204);
		expect(handled).toEqual(["b"]);
	});

	test.each([
		["a source stands twice", ["urn:x"], ["urn:x"]],
		["a sender allows any source", ["urn:x"], "any" as const],
	])("several senders do not start when %s", (_name, first, second) => {
		const keys = createKeySet([mine]);
		expect(() =>
			createWebhookReceiver({
				events: [],
				handlers: {},
				inbox: createMemoryInbox(),
				onError: () => undefined,
				senders: {
					a: { allowedSources: first, keys, types: [] },
					b: { allowedSources: second, keys, types: [] },
				},
				url: URL_,
			}),
		).toThrow("source");
	});

	test("a single sender has its signature checked before its body", async () => {
		const receive = receiver({ b: createKeySet([mine]) });
		expect((await receive(await delivery("{"))).status).toBe(422);
		const forged = await delivery("{", { signer: stranger });
		expect((await receive(forged)).status).toBe(401);
	});
});

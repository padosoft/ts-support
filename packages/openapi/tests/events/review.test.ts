import { describe, expect, test } from "bun:test";

import {
	createEvent,
	createHmacKey,
	createKeySet,
	createMemoryInbox,
	createRemoteKeySet,
	createWebhookReceiver,
	EVENT_MEDIA_TYPE,
	readEvent,
	serializeEvent,
	signRequest,
} from "../../src/events/index";
import { noteSaved } from "./example";
import vector from "./vectors/padosoft-webhook.json";

const signer = await createHmacKey("k", new Uint8Array(32).fill(1));
const A = "https://mine.example/tenants/a";
const B = "https://mine.example/tenants/b";

const delivery = async ({ contentType = EVENT_MEDIA_TYPE, to = A }) => {
	const body = serializeEvent(
		await createEvent(noteSaved, {
			data: { id: "a", title: "T" },
			params: { workspace: "w" },
		}),
	);
	const headers = await signRequest({
		body: new TextEncoder().encode(body),
		contentType,
		method: "POST",
		signer,
		targetUri: A,
	});
	return new Request(to, { body, headers: { ...headers }, method: "POST" });
};

const seen: string[] = [];
const receive = createWebhookReceiver({
	allowedSources: "any",
	events: [noteSaved],
	handlers: {
		"com.example.note.saved.v1": ({ address }) => {
			seen.push(address);
		},
	},
	inbox: createMemoryInbox(),
	keys: createKeySet([signer]),
	onError: () => undefined,
	url: [B, A],
});

describe("answers", () => {
	test("405 says what is allowed", async () => {
		const response = await receive(new Request(A, { method: "PUT" }));
		expect([response.status, response.headers.get("allow")]).toEqual([
			405,
			"POST",
		]);
	});

	test("401 carries a challenge that says nothing of the reason", async () => {
		const response = await receive(new Request(A, { method: "POST" }));
		expect([response.status, response.headers.get("www-authenticate")]).toEqual(
			[401, "Signature"],
		);
	});

	test.each(["text/plain", "application/json", ""])(
		"a content type of %j is 415",
		async (contentType) => {
			const request = await delivery({
				contentType: contentType || "text/x",
			});
			if (!contentType) {
				request.headers.delete("content-type");
			}
			const signed = contentType ? 415 : 401;
			expect((await receive(request)).status).toBe(signed);
		},
	);

	test("the handler learns which address was signed, not asked", async () => {
		expect((await receive(await delivery({ to: B }))).status).toBe(204);
		expect(seen).toEqual([A]);
	});
});

test.each([2_147_483_648, -2_147_483_649])(
	"an integer extension fits 32 bits: %d",
	(value) => {
		const event = {
			hopcount: 0,
			id: "1",
			source: "/s",
			specversion: "1.0",
			type: "a.b",
		} as const;
		expect(() => readEvent(JSON.stringify({ ...event, big: value }))).toThrow(
			"extensions",
		);
		expect(() =>
			serializeEvent({ ...event, extensions: { big: value } }),
		).toThrow("extensions");
		const edge = value > 0 ? value - 1 : value + 1;
		expect(
			readEvent(JSON.stringify({ ...event, big: edge })).extensions,
		).toEqual({ big: edge });
	},
);

test("a fetch that ends late does not bring back a removed key", async () => {
	const jwk = { crv: "Ed25519", kid: "a", kty: "OKP", x: vector.key.x };
	let time = 0;
	let calls = 0;
	let release = (): void => undefined;
	const set = createRemoteKeySet({
		fetch: async () => {
			calls += 1;
			if (calls === 1) {
				await new Promise<void>((resolve) => {
					release = resolve;
				});
				return Response.json({ keys: [jwk] });
			}
			return Response.json({ keys: [] });
		},
		now: () => time,
		timeoutMs: 5,
		url: "https://sender.example/jwks.json",
	});
	await set.find("random-1");
	time = 60_000;
	await set.find("random-2");
	release();
	await Bun.sleep(5);
	expect(await set.find("a")).toBeUndefined();
});

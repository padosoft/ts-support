import { describe, expect, test } from "bun:test";

import {
	createHmacKey,
	createKeySet,
	createMemoryInbox,
	createRemoteKeySet,
	createWebhookReceiver,
	type DeliverOptions,
	type DeliveryState,
	deliverEvent,
	EVENT_MEDIA_TYPE,
	type Inbox,
	type MemoryTransaction,
	serializeEvent,
	signRequest,
} from "../../src/events/index";
import { noteSaved } from "./example";
import vector from "./vectors/padosoft-webhook.json";

const MINE = "https://mine.example/hooks";
const billing = await createHmacKey("k", new Uint8Array(32).fill(1));
const crm = await createHmacKey("k", new Uint8Array(32).fill(2));

const delivery = async ({
	at = MINE as string,
	id = "1",
	signer = billing,
	source = "urn:example:billing",
	to = "",
	type = noteSaved.wireType as string,
}) => {
	const body = serializeEvent({
		data: { id: "a", title: "T" },
		hopcount: 0,
		id,
		source,
		specversion: "1.0",
		type,
	});
	const headers = await signRequest({
		body: new TextEncoder().encode(body),
		contentType: EVENT_MEDIA_TYPE,
		method: "POST",
		signer,
		targetUri: at,
	});
	// The caller chooses the address of the request, so it proves nothing.
	return new Request(to || at, {
		body,
		headers: { ...headers },
		method: "POST",
	});
};

const handled: string[] = [];
const base = () => ({
	events: [noteSaved] as const,
	handlers: {
		"com.example.note.saved.v1": ({ sender }: { readonly sender: string }) => {
			handled.push(sender);
		},
	},
	inbox: createMemoryInbox() as Inbox<MemoryTransaction>,
	onError: () => undefined,
});
const single = () =>
	createWebhookReceiver({
		...base(),
		allowedSources: ["urn:example:billing"],
		keys: createKeySet([billing]),
		url: MINE,
	});

describe("the address of the receiver", () => {
	test("a delivery made for another one is refused, whatever `Host` says", async () => {
		const request = await delivery({ at: "https://other.example/hooks" });
		expect((await single()(request)).status).toBe(401);
	});

	test("its own is accepted behind a proxy, and each of a list", async () => {
		const inside = await delivery({ to: "http://10.0.0.5:3000/hooks" });
		expect((await single()(inside)).status).toBe(204);
		const receive = createWebhookReceiver({
			...base(),
			allowedSources: "any",
			keys: createKeySet([billing]),
			url: ["https://old.example/hooks", "HTTPS://MINE.example:443/hooks"],
		});
		expect((await receive(await delivery({}))).status).toBe(204);
	});

	test.each([[undefined], [[]], ["/hooks"]])("is required: %j", (url) => {
		expect(() =>
			createWebhookReceiver({
				...base(),
				allowedSources: "any",
				keys: createKeySet([billing]),
				// SAFETY: an application without type checks can pass anything.
				url: url as string,
			}),
		).toThrow("url");
	});
});

describe("who may send what", () => {
	test.each([[undefined], [[]], ["urn:example:billing"]])(
		"sources are required: %j",
		(allowedSources) => {
			expect(() =>
				createWebhookReceiver({
					...base(),
					// SAFETY: an application without type checks can pass anything.
					allowedSources: allowedSources as "any",
					keys: createKeySet([billing]),
					url: MINE,
				}),
			).toThrow("allowedSources");
		},
	);

	const several = () =>
		createWebhookReceiver({
			...base(),
			senders: {
				billing: {
					allowedSources: ["urn:example:billing"],
					keys: createKeySet([billing]),
					types: [noteSaved.wireType],
				},
				crm: {
					allowedSources: ["urn:example:crm"],
					keys: createKeySet([crm]),
					types: [],
				},
			},
			url: MINE,
		});

	test("each sender has its own sources and types", async () => {
		const receive = several();
		handled.length = 0;
		expect((await receive(await delivery({}))).status).toBe(204);
		const source = await delivery({ id: "2", source: "urn:example:crm" });
		expect((await receive(source)).status).toBe(401);
		const type = await delivery({
			id: "3",
			signer: crm,
			source: "urn:example:crm",
		});
		expect((await receive(type)).status).toBe(422);
		expect(handled).toEqual(["billing"]);
	});

	test("one sender cannot make another's event a duplicate", async () => {
		const receive = createWebhookReceiver({
			...base(),
			senders: {
				billing: {
					allowedSources: ["urn:example:billing"],
					keys: createKeySet([billing]),
					types: [noteSaved.wireType],
				},
				crm: {
					allowedSources: ["urn:example:crm"],
					keys: createKeySet([crm]),
					types: [noteSaved.wireType],
				},
			},
			url: MINE,
		});
		handled.length = 0;
		await receive(await delivery({ signer: crm, source: "urn:example:crm" }));
		await receive(await delivery({}));
		await receive(await delivery({}));
		expect(handled).toEqual(["crm", "billing"]);
	});
});

describe("remote keys", () => {
	const jwk = (kid: string) => ({
		crv: "Ed25519",
		kid,
		kty: "OKP",
		x: vector.key.x,
	});
	const HOUR = 3_600_000;
	const remote = () => {
		const host = {
			answer: [jwk("a")] as unknown[] | "down" | "slow",
			errors: 0,
			release: (): void => undefined,
			time: 0,
		};
		const set = createRemoteKeySet({
			fetch: async () => {
				const { answer } = host;
				if (answer === "down") {
					return new Response("no", { status: 503 });
				}
				if (answer === "slow") {
					await new Promise<void>((resolve) => {
						host.release = resolve;
					});
					return Response.json({ keys: [jwk("a")] });
				}
				return Response.json({ keys: answer });
			},
			now: () => host.time,
			onError: () => {
				host.errors += 1;
			},
			url: "https://sender.example/jwks.json",
		});
		const has = async (kid: string) => (await set.find(kid)) !== undefined;
		return { has, host };
	};

	test("known keys last 24 hours while the host is down", async () => {
		const { has, host } = remote();
		expect(await has("a")).toBe(true);
		host.answer = "down";
		host.time = 23 * HOUR;
		expect(await has("a")).toBe(true);
		host.time = 24 * HOUR;
		expect(await has("a")).toBe(false);
	});

	test("known keys are served while another request fetches", async () => {
		const { has, host } = remote();
		await has("a");
		host.answer = "slow";
		host.time = 2 * HOUR;
		const first = has("a");
		await Bun.sleep(1);
		expect(await has("a")).toBe(true);
		host.release();
		expect(await first).toBe(true);
	});

	test("a removed key ends at the next successful fetch", async () => {
		const { has, host } = remote();
		await has("a");
		host.answer = [jwk("b")];
		host.time = 2 * HOUR;
		expect(await has("a")).toBe(false);
	});

	test("a set with a secret in it is refused whole", async () => {
		const { has, host } = remote();
		host.answer = [jwk("a"), { k: "A".repeat(43), kid: "s", kty: "oct" }];
		expect([await has("a"), await has("s"), host.errors]).toEqual([
			false,
			false,
			1,
		]);
	});
});

test("any other answer starts the 24 hours of a 401 again", async () => {
	let state: DeliveryState | undefined;
	const at = async (hours: number, status: number) => {
		const options: DeliverOptions = {
			checkTarget: () => true,
			event: JSON.parse(await (await delivery({})).text()),
			fetch: async () => new Response(null, { status }),
			now: () => new Date(Date.UTC(2026, 0, 1, hours)),
			signer: billing,
			state,
			url: MINE,
		};
		const result = await deliverEvent(options);
		({ state } = result);
		return result.nextAttemptAt !== undefined;
	};
	expect(await at(0, 401)).toBe(true);
	expect(await at(1, 503)).toBe(true);
	expect(await at(30, 401)).toBe(true);
	expect(await at(53, 401)).toBe(true);
	expect(await at(54, 401)).toBe(false);
});

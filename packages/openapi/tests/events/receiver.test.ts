import { describe, expect, test } from "bun:test";
import { z } from "zod";

import {
	BATCH_MEDIA_TYPE,
	type CloudEvent,
	createEvent,
	createHmacKey,
	createKeySet,
	createMemoryInbox,
	createWebhookReceiver,
	EVENT_MEDIA_TYPE,
	type EventHandlers,
	type MemoryTransaction,
	serializeBatch,
	serializeEvent,
	signRequest,
} from "../../src/events/index";

import { defineEvent } from "../../src/index";

import { noteSaved } from "./example";

const URL_ = "https://app.example/webhooks?b=2&a=1";
const signer = await createHmacKey("k1", new Uint8Array(32).fill(7));
const other = await createHmacKey("k1", new Uint8Array(32).fill(8));
const note = (title = "T"): Promise<CloudEvent> =>
	createEvent(noteSaved, {
		data: { id: "a", title },
		params: { workspace: "w" },
	});

interface Delivery {
	readonly body?: string;
	readonly contentType?: string;
	readonly created?: Date;
	readonly signedBody?: string;
	readonly signedUrl?: string;
	readonly signer?: typeof signer;
}

const request = async ({
	body = "",
	contentType = EVENT_MEDIA_TYPE,
	created,
	signedBody = body,
	signedUrl = URL_,
	signer: by = signer,
}: Delivery): Promise<Request> => {
	const headers = await signRequest({
		body: new TextEncoder().encode(signedBody),
		contentType,
		method: "POST",
		signer: by,
		targetUri: signedUrl,
		...(created ? { created } : undefined),
	});
	return new Request(URL_, { body, headers: { ...headers }, method: "POST" });
};

type Handlers = EventHandlers<[typeof noteSaved], MemoryTransaction>;

const setup = (handler?: Handlers["com.example.note.saved.v1"]) => {
	const effects: string[] = [];
	const log: string[] = [];
	const receive = createWebhookReceiver({
		events: [noteSaved],
		handlers: {
			"com.example.note.saved.v1":
				handler ??
				(({ event, transaction }) => {
					transaction.onCommit(() => effects.push(event.data.title));
				}),
		},
		inbox: createMemoryInbox(),
		allowedSources: "any",
		keys: createKeySet([signer]),
		url: URL_,
		maxBytes: 4000,
		onError: () => log.push("error"),
		onHopLimit: () => log.push("loop"),
		onRejected: (rejection) =>
			log.push("reason" in rejection ? rejection.reason : "invalid"),
		onUnhandled: () => log.push("unhandled"),
	});
	return { effects, log, receive };
};

const send = async (delivery: Delivery) => {
	const { effects, log, receive } = setup();
	const response = await receive(await request(delivery));
	return { effects, log, status: response.status };
};

describe("receiver", () => {
	test("handles an event and a batch", async () => {
		const one = serializeEvent(await note("one"));
		expect(await send({ body: one })).toEqual({
			effects: ["one"],
			log: [],
			status: 204,
		});
		const two = serializeBatch([await note("a"), await note("b")]);
		expect(
			await send({ body: two, contentType: BATCH_MEDIA_TYPE }),
		).toMatchObject({ effects: ["a", "b"], status: 204 });
	});

	test.each([
		["changed body", { signedBody: "{}" }, "digest_mismatch"],
		[
			"changed URL",
			{ signedUrl: "https://app.example/webhooks?a=1&b=2" },
			"bad_signature",
		],
		[
			"old date",
			{ created: new Date(Date.now() - 301_000) },
			"created_outside_window",
		],
		[
			"future date",
			{ created: new Date(Date.now() + 302_000) },
			"created_outside_window",
		],
		["wrong secret", { signer: other }, "bad_signature"],
		["unknown key", { signer: { ...signer, keyId: "k2" } }, "unknown_key"],
		[
			"swapped algorithm",
			{ signer: { ...signer, algorithm: "ed25519" as const } },
			"algorithm_mismatch",
		],
	])("refuses a %s with the same 401", async (_name, change, reason) => {
		const body = serializeEvent(await note());
		const { effects, log, receive } = setup();
		const response = await receive(await request({ body, ...change }));
		expect(response.status).toBe(401);
		expect(await response.json()).toEqual({
			status: 401,
			title: "Unauthorized",
			type: "about:blank",
		});
		expect(log).toEqual([reason]);
		expect(effects).toEqual([]);
	});

	test("refuses a changed method, missing and foreign signatures", async () => {
		const signed = await request({ body: serializeEvent(await note()) });
		const attempt = async (change: (headers: Headers) => void) => {
			const { log, receive } = setup();
			const copy = new Request(signed.clone());
			change(copy.headers);
			await receive(copy);
			return log[0];
		};
		expect(await attempt((h) => h.delete("signature"))).toBe(
			"signature_missing",
		);
		expect(await attempt((h) => h.set("signature", "sig1=:"))).toBe(
			"signature_malformed",
		);
		const input = signed.headers.get("signature-input") ?? "";
		expect(
			await attempt((h) =>
				h.set("signature-input", input.replace("padosoft-webhook", "other")),
			),
		).toBe("wrong_tag");
		expect(
			await attempt((h) =>
				h.set("signature-input", input.replace(' "content-type"', "")),
			),
		).toBe("components_not_covered");
		expect(await attempt((h) => h.set("content-type", "text/plain"))).toBe(
			"bad_signature",
		);
		const put = new Request(URL_, { headers: signed.headers, method: "PUT" });
		expect((await setup().receive(put)).status).toBe(405);
	});

	test("answers 413 before anything else", async () => {
		const { log, receive } = setup();
		const large = new Request(URL_, { body: "x".repeat(4001), method: "POST" });
		expect((await receive(large)).status).toBe(413);
		const declared = new Request(URL_, {
			headers: { "content-length": "4001" },
			method: "GET",
		});
		expect((await receive(declared)).status).toBe(413);
		expect(log).toEqual([]);
	});

	test("answers 422 and processes nothing of a batch", async () => {
		const good = await note();
		const bad = { ...good, data: { id: 1 }, id: "2" };
		const { effects, receive } = setup();
		const response = await receive(
			await request({
				body: JSON.stringify([good, bad]),
				contentType: BATCH_MEDIA_TYPE,
			}),
		);
		expect(response.status).toBe(422);
		expect(await response.json()).toMatchObject({
			issues: [{ path: "1.data.id" }, { path: "1.data.title" }],
		});
		expect(effects).toEqual([]);
		expect(
			(await send({ body: "{}", contentType: "application/json" })).status,
		).toBe(415);
	});

	test("the same event 5 times in parallel has one effect", async () => {
		const body = serializeEvent(await note("once"));
		const { effects, receive } = setup(async ({ event, transaction }) => {
			await Bun.sleep(5);
			transaction.onCommit(() => effects.push(event.data.title));
		});
		const requests = await Promise.all(
			Array.from({ length: 5 }, () => request({ body })),
		);
		const answers = await Promise.all(requests.map(receive));
		expect(answers.map(({ status }) => status)).toEqual([
			204, 204, 204, 204, 204,
		]);
		expect(effects).toEqual(["once"]);
	});

	test("a failing handler answers 500 and leaves no trace", async () => {
		let calls = 0;
		const { log, receive } = setup(() => {
			calls += 1;
			if (calls === 1) {
				throw new Error("broken");
			}
		});
		const body = serializeEvent(await note());
		expect((await receive(await request({ body }))).status).toBe(500);
		expect((await receive(await request({ body }))).status).toBe(204);
		expect((await receive(await request({ body }))).status).toBe(204);
		expect(calls).toBe(2);
		expect(log).toEqual(["error"]);
	});

	test("two apps that answer each other stop at the limit", async () => {
		let next: CloudEvent | undefined;
		const { log, receive } = setup(async ({ create }) => {
			next = await create(noteSaved, {
				data: { id: "a", title: "again" },
				params: { workspace: "w" },
			});
		});
		const first = await note();
		let current: CloudEvent | undefined = first;
		let status = 204;
		let handled = 0;
		while (current && status === 204 && handled < 20) {
			next = undefined;
			status = (await receive(await request({ body: serializeEvent(current) })))
				.status;
			handled += status === 204 ? 1 : 0;
			if (status === 204) {
				expect(current.correlationid).toBe(first.id);
			}
			current = next ?? current;
		}
		expect(handled).toBe(9);
		expect(status).toBe(422);
		expect(log).toEqual(["loop", "invalid"]);
	});

	test("records an event of a type it does not know", async () => {
		const unknown = { ...(await note()), type: "com.example.note.moved.v1" };
		expect(await send({ body: serializeEvent(unknown) })).toEqual({
			effects: [],
			log: ["unhandled"],
			status: 204,
		});
	});

	test("refuses a source that is not allowed", async () => {
		const receive = createWebhookReceiver({
			allowedSources: ["urn:example:else"],
			events: [],
			handlers: {},
			inbox: createMemoryInbox(),
			keys: createKeySet([signer]),
			url: URL_,
			onError: () => undefined,
		});
		const body = serializeEvent(await note());
		expect((await receive(await request({ body }))).status).toBe(422);
	});

	test("needs a handler for every event", () => {
		createWebhookReceiver({
			events: [noteSaved],
			// @ts-expect-error The handler of the event is missing.
			handlers: {},
			inbox: createMemoryInbox(),
			allowedSources: "any",
			keys: createKeySet([signer]),
			url: URL_,
			onError: () => undefined,
		});
	});
});

test("types the data of each handler", () => {
	const handlers: Handlers = {
		"com.example.note.saved.v1": ({ event }) => {
			const title: string = event.data.title;
			// @ts-expect-error The event has no such field.
			return void [title, event.data.missing];
		},
	};
	expect(Object.keys(handlers)).toEqual([noteSaved.wireType]);
});

test("answers 422, not 500, when a schema finds a great many issues", async () => {
	const many = defineEvent({
		data: z.object({ list: z.array(z.string()) }),
		description: "d",
		source: "urn:example:a",
		type: "com.example.many.sent",
		version: 1,
	});
	const receive = createWebhookReceiver({
		events: [many],
		handlers: { "com.example.many.sent.v1": () => undefined },
		inbox: createMemoryInbox(),
		allowedSources: "any",
		keys: createKeySet([signer]),
		url: URL_,
		onError: () => undefined,
	});
	const body = JSON.stringify({
		specversion: "1.0",
		id: "1",
		source: "urn:example:a",
		type: many.wireType,
		data: { list: new Array(400_000).fill(1) },
	});
	const response = await receive(await request({ body }));
	expect(response.status).toBe(422);
	const { issues } = (await response.json()) as { issues: unknown[] };
	expect(issues).toHaveLength(20);
});

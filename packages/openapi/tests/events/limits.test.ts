// One test for each limit of the sender and the receiver that no other test holds.

import { describe, expect, test } from "bun:test";

import {
	BATCH_MEDIA_TYPE,
	buildSignatureBase,
	contentDigest,
	createHmacKey,
	createKeySet,
	createMemoryInbox,
	createRemoteKeySet,
	createSignatureVerifier,
	createWebhookReceiver,
	type DeliverOptions,
	deliverEvent,
	EVENT_MEDIA_TYPE,
	type InnerList,
	serializeBatch,
	serializeMember,
	signRequest,
} from "../../src/events/index";
import vector from "./vectors/padosoft-webhook.json";

const URL_ = "https://mine.example/hooks";
const signer = await createHmacKey("k", new Uint8Array(32).fill(1));
const event = {
	data: {},
	hopcount: 0,
	id: "1",
	source: "urn:example:a",
	specversion: "1.0",
	type: "com.example.a.sent.v1",
} as const;
const receiver = (onRejected: (rejection: object) => void = () => undefined) =>
	createWebhookReceiver({
		allowedSources: ["urn:example:else"],
		events: [],
		handlers: {},
		inbox: createMemoryInbox(),
		keys: createKeySet([signer]),
		onError: () => undefined,
		onRejected,
		url: URL_,
	});
const signed = async (body: string, contentType = EVENT_MEDIA_TYPE) => {
	const bytes = new TextEncoder().encode(body);
	const headers = await signRequest({
		body: bytes,
		contentType,
		method: "POST",
		signer,
		targetUri: URL_,
	});
	return { body: bytes, headers: new Headers({ ...headers }) };
};
const verify = async (
	change: (headers: Headers) => void,
	maxBytes?: number,
) => {
	const { body, headers } = await signed("{}");
	change(headers);
	const found = await createSignatureVerifier({
		keys: createKeySet([signer]),
		...(maxBytes === undefined ? undefined : { maxBytes }),
	}).verify({ body, headers, method: "POST", targetUri: URL_ });
	return found.ok ? "ok" : found.reason;
};

describe("limits of the receiver", () => {
	test("names at most 20 issues of a batch", async () => {
		const rejected: { issues?: unknown[] }[] = [];
		const body = serializeBatch(Array.from({ length: 30 }, () => event));
		const request = new Request(URL_, {
			...(await signed(body, BATCH_MEDIA_TYPE)),
			method: "POST",
		});
		const response = await receiver((found) => rejected.push(found))(request);
		expect(response.status).toBe(422);
		expect(rejected[0]?.issues).toHaveLength(20);
	});

	test("cuts a long key id before it is logged", async () => {
		const rejected: { keyId?: string }[] = [];
		const { body, headers } = await signed("{}");
		headers.set(
			"signature-input",
			(headers.get("signature-input") ?? "").replace(
				'keyid="k"',
				`keyid="${"k".repeat(500)}"`,
			),
		);
		await receiver((found) => rejected.push(found))(
			new Request(URL_, { body, headers, method: "POST" }),
		);
		expect(rejected[0]?.keyId).toHaveLength(64);
	});

	test("has a size limit in the verifier too", async () => {
		expect(await verify(() => undefined, 1)).toBe("body_too_large");
	});

	test.each(["signature-input", "signature"])(
		"does not read a huge %s",
		async (name) => {
			const padded = await verify((headers) => {
				headers.set(name, `${headers.get(name)}, x="${"a".repeat(5000)}"`);
			});
			expect(padded).toBe("signature_malformed");
		},
	);

	test("tries at most four signatures", async () => {
		const found = await verify((headers) => {
			const input = (headers.get("signature-input") ?? "").slice(5);
			const names = ["a", "b", "c", "d"];
			headers.set(
				"signature-input",
				[...names, "sig1"].map((name) => `${name}=${input}`).join(", "),
			);
			headers.set(
				"signature",
				`${names.map((name) => `${name}=:AAAA:`).join(", ")}, ${headers.get("signature")}`,
			);
		});
		expect(found).toBe("bad_signature");
	});

	test("refuses a signature that has expired", async () => {
		const body = new TextEncoder().encode("{}");
		const headers = new Headers({
			"content-digest": await contentDigest(body),
			"content-type": EVENT_MEDIA_TYPE,
		});
		const now = Math.floor(Date.now() / 1000);
		const input: InnerList = {
			items: ["@method", "@target-uri", "content-type", "content-digest"].map(
				(value) => ({ parameters: new Map(), value }),
			),
			parameters: new Map<string, number | string>([
				["created", now],
				["expires", now - 1],
				["keyid", "k"],
				["alg", "hmac-sha256"],
				["tag", "padosoft-webhook"],
			]),
		};
		const request = { headers, method: "POST", targetUri: URL_ };
		const base = buildSignatureBase(request, input) ?? "";
		const bytes = await signer.sign(new TextEncoder().encode(base));
		headers.set("signature-input", `sig1=${serializeMember(input)}`);
		headers.set("signature", `sig1=:${btoa(String.fromCharCode(...bytes))}:`);
		const found = await createSignatureVerifier({
			keys: createKeySet([signer]),
		}).verify({ ...request, body });
		expect(found).toMatchObject({ reason: "created_outside_window" });
	});

	test.each([
		["types", { senders: { a: { allowedSources: "any", keys: {} } } }],
		["sender", { senders: {} }],
		["keys", { allowedSources: "any" }],
	])("does not start without %s", (word, options) => {
		expect(() =>
			createWebhookReceiver({
				events: [],
				handlers: {},
				inbox: createMemoryInbox(),
				onError: () => undefined,
				url: URL_,
				// SAFETY: an application without type checks can pass anything.
				...(options as { allowedSources: "any"; keys: never }),
			}),
		).toThrow(word);
	});
});

describe("limits of the sender", () => {
	const deliver = (change: Partial<DeliverOptions>) =>
		deliverEvent({
			checkTarget: () => true,
			event,
			fetch: async () => new Response(null, { status: 204 }),
			signer,
			url: URL_,
			...change,
		});

	test("aborts a request that takes too long", async () => {
		let signal: AbortSignal | undefined;
		const result = await deliver({
			fetch: (request) => {
				({ signal } = request);
				return new Promise<never>(() => undefined);
			},
			timeoutMs: 20,
		});
		expect([result.outcome, signal?.aborted]).toEqual(["no_answer", true]);
	});

	test("does not wait for a body that does not end", async () => {
		const result = await deliver({
			fetch: async () => new Response(new ReadableStream(), { status: 500 }),
			timeoutMs: 20,
		});
		expect(result.outcome).toBe("server_error");
	});

	test("stops reading a body that is long", async () => {
		let pulled = 0;
		const endless = new ReadableStream<Uint8Array>({
			pull: (controller) => {
				pulled += 1;
				controller.enqueue(new Uint8Array(1024).fill(97));
				if (pulled === 1000) {
					controller.close();
				}
			},
		});
		await deliver({
			fetch: async () => new Response(endless, { status: 500 }),
		});
		expect(pulled).toBeLessThan(20);
	});

	test("takes a hidden redirect for a refusal", async () => {
		const result = await deliver({
			fetch: async () => Response.error(),
		});
		expect(result.outcome).toBe("rejected");
	});
});

describe("limits of remote keys", () => {
	const jwk = { crv: "Ed25519", kid: "a", kty: "OKP", x: vector.key.x };
	const find = async (answer: (request: Request) => Promise<Response>) => {
		const set = createRemoteKeySet({
			fetch: answer,
			timeoutMs: 20,
			url: "https://sender.example/jwks.json",
		});
		return (await set.find("a"))?.keyId;
	};

	test("asks without following redirects", async () => {
		let redirect = "";
		await find(async (request) => {
			({ redirect } = request);
			return Response.json({ keys: [] });
		});
		expect(redirect).toBe("manual");
	});

	test("takes keys from a 200 only, of at most 64 KiB", async () => {
		const keys = [jwk];
		expect(await find(async () => Response.json({ keys }))).toBe("a");
		expect(
			await find(async () => Response.json({ keys }, { status: 500 })),
		).toBeUndefined();
		// Still a whole document where it is cut off.
		const long = JSON.stringify({ keys }) + " ".repeat(70_000);
		expect(await find(async () => new Response(long))).toBeUndefined();
	});

	test("gives up on a host that does not answer", async () => {
		let signal: AbortSignal | undefined;
		const found = await find((request) => {
			({ signal } = request);
			return new Promise<never>(() => undefined);
		});
		expect([found, signal?.aborted]).toEqual([undefined, true]);
	});
});

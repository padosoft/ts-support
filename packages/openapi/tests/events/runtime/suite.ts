// The same checks on every runtime: the vectors, then a delivery without a network.

import {
	buildSignatureBase,
	contentDigest,
	createEd25519Key,
	createEd25519Signer,
	createEvent,
	createHmacKey,
	createKeySet,
	createMemoryInbox,
	createSignatureVerifier,
	createWebhookReceiver,
	deliverEvent,
	isInnerList,
	parseDictionary,
	supportsEd25519,
} from "../../../src/events/index";

import { noteSaved } from "../example";
import php from "../vectors/padosoft-webhook.json";
import signatures from "../vectors/rfc9421-signatures.json";
import digests from "../vectors/rfc9530-digests.json";
import typescript from "../vectors/typescript-webhook.json";

const encode = (text: string) => new TextEncoder().encode(text);

const checkDigests = async (): Promise<string> => {
	let passed = 0;
	for (const vector of digests.cases) {
		const algorithm = vector.algorithm === "sha-512" ? "sha-512" : "sha-256";
		const found = await contentDigest(encode(vector.content), algorithm);
		passed += found === vector.contentDigest ? 1 : 0;
	}
	return `rfc9530 ${passed}/${digests.cases.length}`;
};

const checkRfc = async (): Promise<string> => {
	const { "test-key-ed25519": ed25519, "test-shared-secret": shared } =
		signatures.keys;
	const keys = createKeySet([
		await createEd25519Key(ed25519.kid, ed25519.x),
		await createHmacKey(
			shared.kid,
			Uint8Array.from(atob(shared.base64), (c) => c.charCodeAt(0)),
		),
	]);
	let passed = 0;
	for (const vector of signatures.cases) {
		const headers = new Headers();
		for (const [name, value] of Object.entries(vector.request.headers)) {
			for (const one of Array.isArray(value) ? value : [value]) {
				headers.append(name, String(one));
			}
		}
		const input = [...parseDictionary(vector.signatureInput).values()][0];
		const signature = [...parseDictionary(vector.signature).values()][0];
		const key = await keys.find(vector.keyid);
		if (
			input &&
			isInnerList(input) &&
			signature &&
			!isInnerList(signature) &&
			signature.value instanceof Uint8Array &&
			key
		) {
			const base = buildSignatureBase({ ...vector.request, headers }, input);
			const valid = await key.verify(encode(base ?? ""), signature.value);
			passed += valid === vector.valid ? 1 : 0;
		}
	}
	return `rfc9421 ${passed}/${signatures.cases.length}`;
};

const checkWebhook = async (vector: typeof php): Promise<string> => {
	const verifier = createSignatureVerifier({
		keys: createKeySet([await createEd25519Key(vector.key.kid, vector.key.x)]),
		now: () => vector.created * 1000,
	});
	const result = await verifier.verify({
		body: encode(vector.body),
		headers: new Headers(vector.headers),
		method: vector.method,
		targetUri: vector.targetUri,
	});
	return result.ok ? "verified" : result.reason;
};

const checkDelivery = async (): Promise<string> => {
	const signer = await createEd25519Signer(php.key.kid, php.key.d);
	const receive = createWebhookReceiver({
		events: [noteSaved],
		handlers: { "com.example.note.saved.v1": () => undefined },
		inbox: createMemoryInbox(),
		allowedSources: "any",
		keys: createKeySet([await createEd25519Key(php.key.kid, php.key.x)]),
		url: "https://hooks.example.com/notes",
		onError: (error) => {
			throw error;
		},
	});
	const event = await createEvent(noteSaved, {
		data: { id: "a", title: "café" },
		params: { workspace: "w" },
	});
	const result = await deliverEvent({
		checkTarget: () => true,
		event,
		fetch: receive,
		signer,
		url: "https://hooks.example.com/notes",
	});
	return `${result.outcome} ${result.responseStatus}`;
};

/** Run by every runtime. */
export const runEventSuite = async (): Promise<readonly string[]> => [
	`ed25519 ${await supportsEd25519()}`,
	await checkDigests(),
	await checkRfc(),
	`php ${await checkWebhook(php)}`,
	`typescript ${await checkWebhook(typescript)}`,
	await checkDelivery(),
];

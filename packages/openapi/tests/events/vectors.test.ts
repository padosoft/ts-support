import { describe, expect, test } from "bun:test";

import {
	buildSignatureBase,
	contentDigest,
	createEd25519Key,
	createEd25519Signer,
	createHmacKey,
	createKeySet,
	createSignatureVerifier,
	type InnerList,
	isInnerList,
	matchesContentDigest,
	parseDictionary,
	readEvent,
	serializeEvent,
	signRequest,
	type VerificationKey,
} from "../../src/events/index";

import { buildVector } from "./vector";
import php from "./vectors/padosoft-webhook.json";
import signatures from "./vectors/rfc9421-signatures.json";
import digests from "./vectors/rfc9530-digests.json";
import typescript from "./vectors/typescript-webhook.json";

const encode = (text: string) => new TextEncoder().encode(text);

describe("RFC 9530", () => {
	for (const {
		algorithm,
		content,
		contentDigest: field,
		name,
	} of digests.cases) {
		test(name, async () => {
			const bytes = encode(content);
			expect(
				await contentDigest(
					bytes,
					algorithm === "sha-512" ? "sha-512" : "sha-256",
				),
			).toBe(field);
			expect(await matchesContentDigest(field, bytes)).toBe(true);
			expect(await matchesContentDigest(field, encode(`${content} `))).toBe(
				false,
			);
		});
	}
});

const readInput = (field: string): InnerList => {
	const member = [...parseDictionary(field).values()][0];
	if (!member || !isInnerList(member)) {
		throw new Error("Expected an inner list.");
	}
	return member;
};

const rfcKey = async (keyId: string): Promise<VerificationKey> => {
	const { "test-key-ed25519": ed25519, "test-shared-secret": shared } =
		signatures.keys;
	return keyId === ed25519.kid
		? await createEd25519Key(keyId, ed25519.x)
		: await createHmacKey(
				keyId,
				Uint8Array.from(atob(shared.base64), (c) => c.charCodeAt(0)),
			);
};

describe("RFC 9421", () => {
	for (const vector of signatures.cases) {
		test(vector.name, async () => {
			const headers = new Headers();
			for (const [name, value] of Object.entries(vector.request.headers)) {
				for (const one of Array.isArray(value) ? value : [value]) {
					headers.append(name, String(one));
				}
			}
			const base = buildSignatureBase(
				{ ...vector.request, headers },
				readInput(vector.signatureInput),
			);
			if ("signatureBase" in vector) {
				expect(base).toBe(String(vector.signatureBase));
			}
			const member = [...parseDictionary(vector.signature).values()][0];
			if (
				!member ||
				isInnerList(member) ||
				!(member.value instanceof Uint8Array)
			) {
				throw new Error("Expected a byte sequence.");
			}
			const key = await rfcKey(vector.keyid);
			expect(await key.verify(encode(base ?? ""), member.value)).toBe(
				vector.valid,
			);
		});
	}
});

describe("webhooks between PHP and TypeScript", () => {
	for (const [name, vector] of [
		["signed by PHP", php],
		["signed by TypeScript", typescript],
	] as const) {
		test(name, async () => {
			const verifier = createSignatureVerifier({
				keys: createKeySet([
					await createEd25519Key(vector.key.kid, vector.key.x),
				]),
				now: () => vector.created * 1000,
			});
			const body = encode(vector.body);
			expect(
				await verifier.verify({
					body,
					headers: new Headers(vector.headers),
					method: vector.method,
					targetUri: vector.targetUri,
				}),
			).toEqual({ created: vector.created, keyId: vector.key.kid, ok: true });
			expect(readEvent(body).source).toStartWith("urn:");
			const signed = await signRequest({
				body,
				contentType: vector.contentType,
				created: new Date(vector.created * 1000),
				method: vector.method,
				signer: await createEd25519Signer(vector.key.kid, vector.key.d),
				targetUri: vector.targetUri,
			});
			expect({ ...signed }).toEqual(vector.headers);
		});
	}

	test("a PHP body keeps its empty object and list", () => {
		expect(serializeEvent(readEvent(php.body))).toContain(
			'"highlights":[],"meta":{}',
		);
	});

	test("the TypeScript file is what the code makes", async () => {
		expect(await buildVector()).toEqual(typescript);
	});
});

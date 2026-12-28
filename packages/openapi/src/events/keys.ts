// Keys for HTTP Message Signatures, with Web Crypto only.

import { fromBase64, toBase64 } from "./structured-fields";

/** The algorithms of RFC 9421 section 3.3 that are supported. */
export type SignatureAlgorithm = "ed25519" | "hmac-sha256";

/** Signs with one key. */
export interface EventSigner {
	readonly algorithm: SignatureAlgorithm;
	readonly keyId: string;
	readonly sign: (
		message: Uint8Array<ArrayBuffer>,
	) => Promise<Uint8Array<ArrayBuffer>>;
}

/** Checks signatures of one key. */
export interface VerificationKey {
	readonly algorithm: SignatureAlgorithm;
	readonly keyId: string;
	/** The public JWK (RFC 8037). Secrets have none. */
	readonly publicJwk?: PublicJwk;
	readonly verify: (
		message: Uint8Array<ArrayBuffer>,
		signature: Uint8Array<ArrayBuffer>,
	) => Promise<boolean>;
}

/** Finds the key a signature names. */
export interface KeyResolver {
	readonly find: (keyId: string) => Promise<VerificationKey | undefined>;
}

export interface PublicJwk {
	readonly alg: "EdDSA";
	readonly crv: "Ed25519";
	readonly kid: string;
	readonly kty: "OKP";
	readonly use: "sig";
	readonly x: string;
}

export interface JwkSet {
	readonly keys: readonly unknown[];
}

/** Thrown where the runtime has no Web Crypto, or none with Ed25519. */
export class CryptoUnsupportedError extends Error {
	/** Says what is missing and what to do. */
	constructor(message: string) {
		super(message);
		this.name = "CryptoUnsupportedError";
	}
}

const ED25519 = { name: "Ed25519" };
const HMAC = { hash: "SHA-256", name: "HMAC" };
const MIN_SECRET_BYTES = 32;
/** The PKCS#8 wrapping of a raw Ed25519 private key (RFC 8410). */
const PKCS8_PREFIX = [48, 46, 2, 1, 0, 48, 5, 6, 3, 43, 101, 112, 4, 34, 4, 32];

/**
 * Web Crypto of this runtime.
 *
 * @throws {CryptoUnsupportedError} Without `crypto.subtle`.
 */
export const requireSubtle = (): SubtleCrypto => {
	const subtle = globalThis.crypto?.subtle;
	if (!subtle) {
		throw new CryptoUnsupportedError(
			"Expected Web Crypto (crypto.subtle), found none. Browsers have it only on https and localhost; React Native needs a polyfill.",
		);
	}
	return subtle;
};

const asEd25519 = async <Result>(
	work: (subtle: SubtleCrypto) => Promise<Result>,
): Promise<Result> => {
	const subtle = requireSubtle();
	try {
		return await work(subtle);
	} catch (error) {
		if (error instanceof Error && error.name === "NotSupportedError") {
			throw new CryptoUnsupportedError(
				"This runtime has no Ed25519 in Web Crypto. Use a newer version, or hmac-sha256 keys.",
			);
		}
		throw error;
	}
};

/**
 * Tells whether this runtime can use Ed25519 keys. Run it at start where the
 * runtime is not known.
 */
export const supportsEd25519 = async (): Promise<boolean> => {
	try {
		await requireSubtle().generateKey(ED25519, false, ["sign", "verify"]);
		return true;
	} catch {
		return false;
	}
};

const toBase64Url = (bytes: Uint8Array): string =>
	toBase64(bytes).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/u, "");

const fromBase64Url = (text: string): Uint8Array<ArrayBuffer> | undefined =>
	/^[A-Za-z0-9_-]*$/u.test(text)
		? fromBase64(text.replaceAll("-", "+").replaceAll("_", "/"))
		: undefined;

const checkKeyId = (keyId: string): void => {
	if (!/^[ -~]+$/u.test(keyId)) {
		throw new Error("Expected a key id of printable ASCII characters.");
	}
};

const readBytes = (
	key: Uint8Array | string,
	length: (size: number) => boolean,
	expected: string,
): Uint8Array<ArrayBuffer> => {
	const bytes =
		typeof key === "string" ? fromBase64Url(key) : new Uint8Array(key);
	if (!bytes || !length(bytes.length)) {
		// The value is a secret, so it is not repeated.
		throw new Error(`Expected ${expected}.`);
	}
	return bytes;
};

/**
 * Signs with an Ed25519 private key.
 *
 * @param keyId - What receivers use to find the public key.
 * @param privateKey - The 32 bytes, or their base64url text: the `d` of a JWK.
 * @throws {CryptoUnsupportedError} Where the runtime has no Ed25519.
 */
export const createEd25519Signer = async (
	keyId: string,
	privateKey: Uint8Array | string,
): Promise<EventSigner> => {
	checkKeyId(keyId);
	const seed = readBytes(
		privateKey,
		(size) => size === 32,
		"an Ed25519 private key of 32 bytes",
	);
	const key = await asEd25519((subtle) =>
		subtle.importKey(
			"pkcs8",
			Uint8Array.from([...PKCS8_PREFIX, ...seed]),
			ED25519,
			false,
			["sign"],
		),
	);

	return {
		algorithm: "ed25519",
		keyId,
		sign: async (message) =>
			new Uint8Array(await requireSubtle().sign(ED25519, key, message)),
	};
};

/**
 * A public key that checks Ed25519 signatures.
 *
 * @param keyId - The id senders name.
 * @param publicKey - The 32 bytes, or their base64url text: the `x` of a JWK.
 * @throws {CryptoUnsupportedError} Where the runtime has no Ed25519.
 */
export const createEd25519Key = async (
	keyId: string,
	publicKey: Uint8Array | string,
): Promise<VerificationKey> => {
	checkKeyId(keyId);
	const bytes = readBytes(
		publicKey,
		(size) => size === 32,
		"an Ed25519 public key of 32 bytes",
	);
	const key = await asEd25519((subtle) =>
		subtle.importKey("raw", bytes, ED25519, false, ["verify"]),
	);

	return {
		algorithm: "ed25519",
		keyId,
		publicJwk: {
			kty: "OKP",
			crv: "Ed25519",
			x: toBase64Url(bytes),
			kid: keyId,
			use: "sig",
			alg: "EdDSA",
		},
		verify: async (message, signature) =>
			signature.length === 64 &&
			(await requireSubtle().verify(ED25519, key, signature, message)),
	};
};

/** Compares in a time that does not depend on where the bytes differ. */
const equalInConstantTime = (left: Uint8Array, right: Uint8Array): boolean => {
	let difference = left.length === right.length ? 0 : 1;
	for (let index = 0; index < left.length; index += 1) {
		difference += Math.abs((left[index] ?? 0) - (right[index] ?? 0));
	}
	return difference === 0;
};

/**
 * A shared secret that both signs and checks with HMAC-SHA256.
 *
 * @param keyId - The id both sides know the secret by.
 * @param secret - At least 32 bytes, or their base64url text: the `k` of a JWK.
 */
export const createHmacKey = async (
	keyId: string,
	secret: Uint8Array | string,
): Promise<EventSigner & VerificationKey> => {
	checkKeyId(keyId);
	const bytes = readBytes(
		secret,
		(size) => size >= MIN_SECRET_BYTES,
		"an HMAC secret of at least 32 bytes",
	);
	const key = await requireSubtle().importKey("raw", bytes, HMAC, false, [
		"sign",
	]);
	const sign = async (
		message: Uint8Array<ArrayBuffer>,
	): Promise<Uint8Array<ArrayBuffer>> =>
		new Uint8Array(await requireSubtle().sign(HMAC, key, message));

	return {
		algorithm: "hmac-sha256",
		keyId,
		sign,
		verify: async (message, signature) =>
			equalInConstantTime(await sign(message), signature),
	};
};

/**
 * Keys by id. Two or more may be valid at once, which is how a key is rotated.
 */
export const createKeySet = (keys: readonly VerificationKey[]): KeyResolver => {
	const byId = new Map(keys.map((key) => [key.keyId, key]));
	return {
		find: (keyId) => Promise.resolve(byId.get(keyId)),
	};
};

/** The public JWK Set to publish. HMAC secrets are never part of it. */
export const toPublicJwkSet = (
	keys: readonly VerificationKey[],
): { readonly keys: readonly PublicJwk[] } => ({
	keys: keys.flatMap(({ publicJwk }) => (publicJwk ? [publicJwk] : [])),
});

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Reads the keys of a JWK Set (RFC 7517). Keys of another type or curve, or
 * that are not well formed, are skipped.
 *
 * @param set - The set, as JSON text or parsed.
 * @param options - `allowSecrets` reads `oct` keys as HMAC secrets. Never set it for a set fetched from elsewhere.
 * @throws {Error} When it is not a JWK Set.
 * @throws {CryptoUnsupportedError} When it has Ed25519 keys and the runtime has no Ed25519.
 */
export const readJwkSet = async (
	set: JwkSet | string,
	{ allowSecrets = false }: { readonly allowSecrets?: boolean } = {},
): Promise<VerificationKey[]> => {
	let parsed: unknown = set;
	if (typeof set === "string") {
		try {
			parsed = JSON.parse(set);
		} catch {
			throw new Error("Expected a JWK Set, found text that is not JSON.");
		}
	}
	const { keys: entries } = isRecord(parsed) ? parsed : {};
	if (!Array.isArray(entries)) {
		throw new Error('Expected a JWK Set: an object with a "keys" list.');
	}
	const keys: VerificationKey[] = [];
	for (const jwk of entries) {
		if (!isRecord(jwk)) {
			continue;
		}
		const { crv, k, kid, kty, x } = jwk;
		if (typeof kid !== "string" || !/^[ -~]+$/u.test(kid)) {
			continue;
		}
		if (kty === "OKP" && crv === "Ed25519" && typeof x === "string") {
			if (fromBase64Url(x)?.length === 32) {
				keys.push(await createEd25519Key(kid, x));
			}
		} else if (
			allowSecrets &&
			kty === "oct" &&
			typeof k === "string" &&
			(fromBase64Url(k)?.length ?? 0) >= MIN_SECRET_BYTES
		) {
			keys.push(await createHmacKey(kid, k));
		}
	}

	return keys;
};

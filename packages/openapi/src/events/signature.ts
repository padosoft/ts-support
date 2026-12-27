// HTTP Message Signatures (RFC 9421) over a Content-Digest (RFC 9530). The
// covered components, the tag and the order of the checks are those of the PHP package.

import { type EventSigner, type KeyResolver, requireSubtle } from "./keys";
import {
	type BareItem,
	type InnerList,
	isInnerList,
	type Member,
	parseDictionary,
	serializeItem,
	serializeMember,
	toBase64,
} from "./structured-fields";

/** The `tag` of a webhook signature, so that one made for another purpose is not accepted. */
export const SIGNATURE_TAG = "padosoft-webhook";
/** What a webhook signature must cover. */
export const COVERED_COMPONENTS = [
	"@method",
	"@target-uri",
	"content-type",
	"content-digest",
] as const;
/** Largest body accepted, unless said otherwise. */
export const DEFAULT_MAX_BYTES = 1_048_576;

const TOLERANCE_SECONDS = 300;
const MAX_FIELD_LENGTH = 4096;
const MAX_SIGNATURES = 4;
const DIGESTS = [
	["sha-256", "SHA-256"],
	["sha-512", "SHA-512"],
] as const;

export type DigestAlgorithm = (typeof DIGESTS)[number][0];

/** Parts of a request that a signature can cover. */
export interface SignableRequest {
	readonly headers: Headers;
	readonly method: string;
	/** The full URL, with the query as sent. */
	readonly targetUri: string;
}

/**
 * Writes a `Content-Digest` field value.
 *
 * @example
 * await contentDigest(body); // "sha-256=:...:"
 */
export const contentDigest = async (
	body: Uint8Array<ArrayBuffer>,
	algorithm: DigestAlgorithm = "sha-256",
): Promise<string> => {
	const hash = algorithm === "sha-512" ? "SHA-512" : "SHA-256";
	const digest = await requireSubtle().digest(hash, body);
	return `${algorithm}=:${toBase64(new Uint8Array(digest))}:`;
};

const readDictionary = (field: string): Map<string, Member> | undefined => {
	try {
		return parseDictionary(field);
	} catch {
		return undefined;
	}
};

/**
 * Tells whether a `Content-Digest` field matches a body: it has at least one
 * supported digest, and every supported one matches.
 */
export const matchesContentDigest = async (
	field: string,
	body: Uint8Array<ArrayBuffer>,
): Promise<boolean> => {
	const members = readDictionary(field);
	let checked = false;

	for (const [name] of DIGESTS) {
		const member = members?.get(name);
		if (member === undefined) {
			continue;
		}
		if (isInnerList(member) || !(member.value instanceof Uint8Array)) {
			return false;
		}
		const expected = await contentDigest(body, name);
		if (expected !== `${name}=:${toBase64(member.value)}:`) {
			return false;
		}
		checked = true;
	}

	return checked;
};

const URI = /^([A-Za-z][A-Za-z0-9+.-]*):\/\/([^/?#]+)([^?#]*)/u;

const componentValue = (
	{ headers, method, targetUri }: SignableRequest,
	name: string,
): string | undefined => {
	if (!name.startsWith("@")) {
		// Only field names in lower case, as section 2.1 asks. `get` joins repeated fields.
		return name === name.toLowerCase() &&
			/^[!#$%&'*+.^_`|~0-9a-z-]+$/u.test(name)
			? (headers.get(name) ?? undefined)
			: undefined;
	}
	if (name === "@method") {
		return method;
	}
	if (name === "@target-uri") {
		return targetUri;
	}
	const [, scheme, authority, path] = URI.exec(targetUri) ?? [];
	if (scheme === undefined || authority === undefined) {
		return undefined;
	}
	if (name === "@authority") {
		const defaultPort = scheme.toLowerCase() === "https" ? /:443$/u : /:80$/u;
		// ASCII only: `toLowerCase` would turn the Kelvin sign into "k".
		return authority
			.replaceAll(/[A-Z]/gu, (letter) => letter.toLowerCase())
			.replace(defaultPort, "");
	}
	return name === "@path" ? path || "/" : undefined;
};

/**
 * Builds the signature base of RFC 9421 section 2.5 for a request. Supports
 * `@method`, `@target-uri`, `@authority`, `@path` and header fields, without
 * component parameters.
 *
 * @param request - The request.
 * @param input - A member of `Signature-Input`: the components and their parameters.
 * @returns The base, or `undefined` when it cannot be built, so that no signature can be valid.
 */
export const buildSignatureBase = (
	request: SignableRequest,
	input: InnerList,
): string | undefined => {
	const seen = new Set<string>();
	let base = "";

	for (const { parameters, value: name } of input.items) {
		if (typeof name !== "string" || parameters.size > 0 || seen.has(name)) {
			return undefined;
		}
		seen.add(name);
		const value = componentValue(request, name);
		if (
			value === undefined ||
			/[^ -~\t]/u.test(value) ||
			!/^[!-~]+$/u.test(name)
		) {
			return undefined;
		}
		base += `${serializeItem({ parameters: new Map(), value: name })}: ${value}\n`;
	}

	return `${base}"@signature-params": ${serializeMember(input)}`;
};

export interface SignRequestOptions {
	readonly body: Uint8Array<ArrayBuffer>;
	readonly contentType: string;
	/** When the signature is made. Left out, now. */
	readonly created?: Date;
	readonly method: string;
	readonly signer: EventSigner;
	/** The full URL, exactly as it will be sent. */
	readonly targetUri: string;
}

/** The fields a signed request carries. */
export interface SignedHeaders {
	readonly "Content-Digest": string;
	readonly "Content-Type": string;
	readonly Signature: string;
	readonly "Signature-Input": string;
}

/**
 * Signs a webhook request. Sign again for every attempt: a signature is valid
 * for five minutes.
 *
 * @throws {Error} When the URL or the content type has characters that cannot be signed.
 */
export const signRequest = async ({
	body,
	contentType,
	created = new Date(),
	method,
	signer,
	targetUri,
}: SignRequestOptions): Promise<SignedHeaders> => {
	const digest = await contentDigest(body);
	const input: InnerList = {
		items: COVERED_COMPONENTS.map((value) => ({
			parameters: new Map(),
			value,
		})),
		parameters: new Map<string, BareItem>([
			["created", Math.floor(created.getTime() / 1000)],
			["keyid", signer.keyId],
			["alg", signer.algorithm],
			["tag", SIGNATURE_TAG],
		]),
	};
	const base = buildSignatureBase(
		{
			headers: new Headers({
				"content-digest": digest,
				"content-type": contentType,
			}),
			method,
			targetUri,
		},
		input,
	);
	if (base === undefined) {
		throw new Error(
			"The request cannot be signed: its method, URL or content type is not printable ASCII.",
		);
	}
	const signature = await signer.sign(new TextEncoder().encode(base));

	return {
		"Content-Type": contentType,
		"Content-Digest": digest,
		"Signature-Input": `sig1=${serializeMember(input)}`,
		Signature: `sig1=${serializeItem({ parameters: new Map(), value: signature })}`,
	};
};

/** Why a signature was refused. For logs only: the answer is the same for all. */
export type SignatureRejection =
	| "algorithm_mismatch"
	| "bad_signature"
	| "body_too_large"
	| "components_not_covered"
	| "created_outside_window"
	| "digest_mismatch"
	| "signature_malformed"
	| "signature_missing"
	| "unknown_key"
	| "wrong_tag";

export type SignatureCheck =
	| { readonly created: number; readonly keyId: string; readonly ok: true }
	| {
			readonly keyId?: string;
			readonly ok: false;
			readonly reason: SignatureRejection;
	  };

export interface ReceivedRequest extends SignableRequest {
	/** The raw bytes. */
	readonly body: Uint8Array<ArrayBuffer>;
}

/** Checks that a request comes from a sender. Implement it to read another scheme. */
export interface EventVerifier {
	readonly verify: (request: ReceivedRequest) => Promise<SignatureCheck>;
}

export interface VerifierOptions {
	readonly keys: KeyResolver;
	readonly maxBytes?: number;
	/** Milliseconds since 1970. For tests. */
	readonly now?: () => number;
	/** How far `created` may be from now, in seconds. */
	readonly toleranceSeconds?: number;
}

/**
 * Makes the verifier of webhook signatures. It checks, in this order: size,
 * covered components, the algorithm of the key, `created`, digest, signature.
 */
export const createSignatureVerifier = ({
	keys,
	maxBytes = DEFAULT_MAX_BYTES,
	now = Date.now,
	toleranceSeconds = TOLERANCE_SECONDS,
}: VerifierOptions): EventVerifier => {
	const check = async (
		request: ReceivedRequest,
		input: InnerList,
		signature: Member | undefined,
	): Promise<SignatureCheck> => {
		if (
			!signature ||
			isInnerList(signature) ||
			!(signature.value instanceof Uint8Array)
		) {
			return { ok: false, reason: "signature_malformed" };
		}
		const covered = new Set(input.items.map(({ value }) => value));
		if (!COVERED_COMPONENTS.every((name) => covered.has(name))) {
			return { ok: false, reason: "components_not_covered" };
		}
		const keyId = input.parameters.get("keyid");
		const created = input.parameters.get("created");
		const expires = input.parameters.get("expires");
		if (
			typeof keyId !== "string" ||
			typeof created !== "number" ||
			(expires !== undefined && typeof expires !== "number")
		) {
			return { ok: false, reason: "signature_malformed" };
		}
		const refuse = (reason: SignatureRejection): SignatureCheck => ({
			keyId,
			ok: false,
			reason,
		});
		const key = await keys.find(keyId);
		if (!key) {
			return refuse("unknown_key");
		}
		if (input.parameters.get("alg") !== key.algorithm) {
			return refuse("algorithm_mismatch");
		}
		const seconds = Math.floor(now() / 1000);
		if (
			Math.abs(seconds - created) > toleranceSeconds ||
			(expires !== undefined && expires < seconds)
		) {
			return refuse("created_outside_window");
		}
		const digest = request.headers.get("content-digest") ?? "";
		if (!(await matchesContentDigest(digest, request.body))) {
			return refuse("digest_mismatch");
		}
		const base = buildSignatureBase(request, input);
		return base !== undefined &&
			(await key.verify(new TextEncoder().encode(base), signature.value))
			? { created, keyId, ok: true }
			: refuse("bad_signature");
	};

	return {
		verify: async (request) => {
			if (request.body.byteLength > maxBytes) {
				return { ok: false, reason: "body_too_large" };
			}
			const inputField = request.headers.get("signature-input");
			const signatureField = request.headers.get("signature");
			if (inputField === null || signatureField === null) {
				return { ok: false, reason: "signature_missing" };
			}
			const inputs =
				inputField.length <= MAX_FIELD_LENGTH
					? readDictionary(inputField)
					: undefined;
			const signatures =
				signatureField.length <= MAX_FIELD_LENGTH
					? readDictionary(signatureField)
					: undefined;
			if (!inputs || !signatures) {
				return { ok: false, reason: "signature_malformed" };
			}

			let failure: SignatureCheck = { ok: false, reason: "wrong_tag" };
			let tried = 0;
			for (const [label, input] of inputs) {
				if (
					!isInnerList(input) ||
					input.parameters.get("tag") !== SIGNATURE_TAG
				) {
					continue;
				}
				tried += 1;
				if (tried > MAX_SIGNATURES) {
					break;
				}
				failure = await check(request, input, signatures.get(label));
				if (failure.ok) {
					break;
				}
			}

			return failure;
		},
	};
};

// `Idempotency-Key`, after draft-ietf-httpapi-idempotency-key-header-09.

/** A key as one caller used it on one endpoint. */
export interface IdempotencyKey {
	readonly key: string;
	/** Keeps callers, tenants and endpoints apart. */
	readonly scope: string;
}

/** An answer kept to be sent again. */
export interface StoredAnswer {
	readonly body: Uint8Array<ArrayBuffer> | null;
	readonly headers: readonly (readonly [string, string])[];
	readonly status: number;
}

export type IdempotencyClaim =
	| {
			/** Left out while the first request is still running. */
			readonly answer?: StoredAnswer;
			/** Digest of the request that used the key first. */
			readonly fingerprint: string;
			readonly state: "taken";
	  }
	| { readonly state: "claimed" };

/**
 * Where idempotency keys are kept. `claim` must be atomic: of two calls with the
 * same key, one gets `claimed`. A real store also expires keys, and frees one
 * whose request never ended.
 */
export interface IdempotencyStore {
	/** Takes the key for this request, or says what it was taken for. */
	readonly claim: (
		key: IdempotencyKey,
		fingerprint: string,
	) => Promise<IdempotencyClaim>;
	/** Keeps the answer of a claimed key. */
	readonly complete: (
		key: IdempotencyKey,
		answer: StoredAnswer,
	) => Promise<void>;
	/** Frees a claimed key, so the request can be made again. */
	readonly release: (key: IdempotencyKey) => Promise<void>;
}

/**
 * A store that lives in memory, for tests. It forgets everything on restart and
 * is not shared between instances, so never use it in production.
 */
export const createMemoryIdempotencyStore = (): IdempotencyStore => {
	const entries = new Map<
		string,
		{ answer?: StoredAnswer; readonly fingerprint: string }
	>();
	const nameOf = ({ key, scope }: IdempotencyKey): string =>
		JSON.stringify([scope, key]);

	return {
		claim: (key, fingerprint) => {
			const name = nameOf(key);
			const found = entries.get(name);

			if (found) {
				return Promise.resolve({ ...found, state: "taken" });
			}

			entries.set(name, { fingerprint });

			return Promise.resolve({ state: "claimed" });
		},
		complete: (key, answer) => {
			const found = entries.get(nameOf(key));

			if (found) {
				found.answer = answer;
			}

			return Promise.resolve();
		},
		release: (key) => {
			entries.delete(nameOf(key));

			return Promise.resolve();
		},
	};
};

const STRING = /^"((?:[ !#-[\]-~]|\\["\\])*)"$/u;
const BARE = /^[!#-~]+$/u;
const MAX_LENGTH = 255;

/**
 * Reads the header. The draft writes the key as a quoted string; a key without
 * quotes is accepted too.
 *
 * @returns The key, or `undefined` when the value is not a usable one.
 */
export const readIdempotencyKey = (value: string): string | undefined => {
	const quoted = STRING.exec(value)?.[1]?.replaceAll(/\\(["\\])/gu, "$1");
	const key = quoted ?? (BARE.test(value) ? value : undefined);

	return key && key.length <= MAX_LENGTH ? key : undefined;
};

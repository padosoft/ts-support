// A sender's published JWK Set, so that it can change keys without contacting us.

import { type KeyResolver, readJwkSet, type VerificationKey } from "./keys";
import { readLimited } from "./read-limited";

export interface RemoteKeySetOptions {
	/** How long a fetched set is fresh, in seconds. */
	readonly cacheSeconds?: number;
	/** Least time between two fetches, in seconds, whatever their result. */
	readonly cooldownSeconds?: number;
	/** Left out, the global `fetch`. */
	readonly fetch?: (request: Request) => Promise<Response>;
	/** Milliseconds since 1970. For tests. */
	readonly now?: () => number;
	/** Told why a fetch failed. */
	readonly onError?: (error: unknown) => void;
	readonly timeoutMs?: number;
	/** Address of the JWK Set. Configure it yourself; never take it from a request. */
	readonly url: string;
}

const MAX_BYTES = 65_536;
/** How long known keys stay valid while no newer set can be had. */
const STALE_MS = 86_400_000;
/** How long one delivery waits for a newer set when its key is already known. */
const KNOWN_WAIT_MS = 3000;

const hasSecret = (text: string): boolean => {
	try {
		const set: unknown = JSON.parse(text);
		const { keys } = Object(set);
		return Array.isArray(keys) && keys.some((key) => Object(key).kty === "oct");
	} catch {
		// `readJwkSet` says what is wrong with it.
		return false;
	}
};

/**
 * Keys fetched from an address. The set is fresh for an hour. An unknown key id
 * fetches it again, at most once a minute, because anybody can send a made-up
 * key id. A set with an HMAC secret in it is refused whole.
 *
 * While a newer set is being fetched, or its host cannot be reached, the known
 * keys stay valid for up to 24 hours. A key the host has removed stops being
 * valid at the next successful fetch. Create it once, not for every request.
 */
export const createRemoteKeySet = ({
	cacheSeconds = 3600,
	cooldownSeconds = 60,
	fetch: send = (request) => fetch(request),
	now = Date.now,
	onError,
	timeoutMs = 10_000,
	url,
}: RemoteKeySetOptions): KeyResolver => {
	let keys = new Map<string, VerificationKey>();
	let fetchedAt = Number.NEGATIVE_INFINITY;
	let attemptedAt = Number.NEGATIVE_INFINITY;
	let running: Promise<void> | undefined;
	// So that a fetch which ends late cannot undo what a later one found.
	let started = 0;
	let applied = 0;

	const load = async (): Promise<void> => {
		started += 1;
		const turn = started;
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), timeoutMs);
		try {
			const response = await send(
				new Request(url, {
					headers: { accept: "application/jwk-set+json, application/json" },
					redirect: "manual",
					signal: controller.signal,
				}),
			);
			if (response.status !== 200) {
				await response.body?.cancel();
				throw new Error(
					`Expected status 200 from the JWK Set, found ${response.status}.`,
				);
			}
			const { bytes, truncated } = await readLimited(response.body, MAX_BYTES);
			if (truncated) {
				throw new Error("Expected a JWK Set of at most 64 KiB.");
			}
			const text = new TextDecoder().decode(bytes);
			if (hasSecret(text)) {
				throw new Error("Expected a JWK Set of public keys, found a secret.");
			}
			const found = await readJwkSet(text);
			if (turn > applied) {
				applied = turn;
				keys = new Map(found.map((key) => [key.keyId, key]));
				fetchedAt = now();
			}
		} catch (error) {
			onError?.(error);
		} finally {
			clearTimeout(timer);
		}
	};

	/** Waits for a fetch, but never for ever: on Workers its request may have been cancelled. */
	const settle = async (work: Promise<void>, most: number): Promise<void> => {
		let timer: ReturnType<typeof setTimeout> | undefined;
		await Promise.race([
			work,
			new Promise<void>((resolve) => {
				timer = setTimeout(resolve, most);
			}),
		]);
		clearTimeout(timer);
	};

	const begin = (): void => {
		attemptedAt = now();
		running = load();
	};

	/**
	 * Waits for the fetch under way. On Workers a fetch belongs to the request
	 * that began it, and one whose request has ended can never settle: waiting
	 * for it fails. It is then dropped, and begun again by the first that waits.
	 */
	const waitForFetch = async (most: number): Promise<void> => {
		const awaited = running;
		if (!awaited) {
			return;
		}
		try {
			await settle(awaited, most);
		} catch {
			if (running === awaited) {
				begin();
			}
			// A second failure is left to the next delivery.
			await settle(running ?? awaited, most).catch(() => undefined);
		}
	};

	const usable = (keyId: string): VerificationKey | undefined =>
		now() - fetchedAt < Math.max(STALE_MS, cacheSeconds * 1000)
			? keys.get(keyId)
			: undefined;

	return {
		find: async (keyId) => {
			const known = usable(keyId);
			if (known && now() - fetchedAt < cacheSeconds * 1000) {
				return known;
			}
			const due = now() - attemptedAt >= cooldownSeconds * 1000;
			if (known && !due) {
				return known;
			}
			if (due) {
				begin();
			}
			// The request that starts a fetch waits for it, because a Worker may
			// stop one that nothing waits for.
			await waitForFetch(
				known ? Math.min(KNOWN_WAIT_MS, timeoutMs) : timeoutMs,
			);
			return usable(keyId);
		},
	};
};

import {
	defaultLogger,
	runInBackground,
	type WaitUntilContext,
	type WorkerLogger,
} from "./background";

/** A KV namespace, or anything that behaves like one. */
export interface KvStore {
	get(key: string): Promise<string | null>;
	put(
		key: string,
		value: string,
		options?: { expiration?: number },
	): Promise<void>;
	delete(key: string): Promise<void>;
}

/**
 * The upstream is struggling (a 429, a 5xx, a network error with status `0`),
 * which is not the same as "not found".
 */
export class UpstreamFailureError extends Error {
	readonly status: number;
	readonly retryAfterSeconds: number | null;

	constructor(
		operation: string,
		status: number,
		retryAfterSeconds: number | null = null,
	) {
		super(`${operation}: upstream failure HTTP ${status}`);
		this.name = "UpstreamFailureError";
		this.status = status;
		this.retryAfterSeconds = retryAfterSeconds;
	}
}

export const isUpstreamFailure = (
	error: unknown,
): error is UpstreamFailureError => error instanceof UpstreamFailureError;

export interface SwrPutOptions {
	/** After this, the value is stale: still served, and refreshed. */
	softTtlSeconds: number;
	/** After this, KV drops the value. Default one day. */
	hardTtlSeconds?: number;
}

export interface SwrOptions<T> extends SwrPutOptions {
	kv: KvStore;
	ctx: WaitUntilContext;
	key: string;
	/**
	 * Loads the value. `null` means "not found" and nothing else: throw on
	 * every failure, best an `UpstreamFailureError`.
	 */
	load: () => Promise<T | null | undefined>;
	/**
	 * How long to trust a load started by another request, which may never
	 * settle if that request is cancelled. Default 8 seconds.
	 */
	waiterDeadlineMs?: number;
	logger?: Pick<WorkerLogger, "warn">;
}

interface StoredEntry {
	_swr: 1;
	d: unknown;
	/** When the value becomes stale, in unix seconds. */
	s: number;
}

const DEFAULT_HARD_TTL_SECONDS = 86_400;
const DEFAULT_WAITER_DEADLINE_MS = 8000;
// A waiter follows the load in flight and, if that one is abandoned, the one
// retry its fellow waiters share.
const MAX_SHARED_LOADS = 2;

const nowSeconds = (): number => Math.floor(Date.now() / 1000);

const isStoredEntry = (value: unknown): value is StoredEntry =>
	typeof value === "object" &&
	value !== null &&
	(value as Partial<StoredEntry>)._swr === 1 &&
	"d" in value &&
	"s" in value;

export const kvSwrPut = async <T>(
	kv: KvStore,
	key: string,
	data: T,
	options: SwrPutOptions,
): Promise<void> => {
	const { softTtlSeconds, hardTtlSeconds = DEFAULT_HARD_TTL_SECONDS } = options;
	const now = nowSeconds();
	const entry: StoredEntry = {
		_swr: 1,
		d: data ?? null,
		s: now + softTtlSeconds,
	};
	await kv.put(key, JSON.stringify(entry), {
		expiration: now + hardTtlSeconds,
	});
};

/**
 * Reads a value and whether it is stale. JSON written without the envelope counts
 * as fresh data; anything unreadable counts as absent.
 */
export const kvSwrGet = async <T>(
	kv: KvStore,
	key: string,
): Promise<{ data: T; isStale: boolean } | null> => {
	const raw = await kv.get(key);
	if (raw === null) return null;

	try {
		const parsed: unknown = JSON.parse(raw);
		if (!isStoredEntry(parsed)) return { data: parsed as T, isStale: false };
		return { data: parsed.d as T, isStale: nowSeconds() >= parsed.s };
	} catch {
		return null;
	}
};

interface StoreState {
	/** Loads in flight after a miss, so that concurrent requests share one. */
	loading: Map<string, Promise<unknown>>;
	/** When the running refresh of a stale key started. */
	refreshing: Map<string, { startedAt: number }>;
}

// One state per store: the same key in two namespaces is two different values.
const states = new WeakMap<KvStore, StoreState>();

const stateOf = (kv: KvStore): StoreState => {
	let state = states.get(kv);
	if (!state) {
		state = { loading: new Map(), refreshing: new Map() };
		states.set(kv, state);
	}
	return state;
};

type Outcome =
	| { kind: "value"; value: unknown }
	| { kind: "error"; error: unknown }
	| { kind: "timeout" };

const withDeadline = (
	promise: Promise<unknown>,
	milliseconds: number,
): Promise<Outcome> =>
	new Promise((resolve) => {
		const timer = setTimeout(() => resolve({ kind: "timeout" }), milliseconds);
		promise.then(
			(value) => {
				clearTimeout(timer);
				resolve({ kind: "value", value });
			},
			(error: unknown) => {
				clearTimeout(timer);
				resolve({ kind: "error", error });
			},
		);
	});

const refresh = <T>(options: SwrOptions<T>, state: StoreState): void => {
	const {
		kv,
		ctx,
		key,
		load,
		logger,
		waiterDeadlineMs = DEFAULT_WAITER_DEADLINE_MS,
	} = options;
	const running = state.refreshing.get(key);
	if (running && Date.now() - running.startedAt < waiterDeadlineMs) return;

	const own = { startedAt: Date.now() };
	state.refreshing.set(key, own);
	runInBackground(
		ctx,
		"stale-while-revalidate refresh",
		async () => {
			try {
				const fresh = await load();
				if (fresh === null || fresh === undefined) await kv.delete(key);
				else await kvSwrPut(kv, key, fresh, options);
			} finally {
				if (state.refreshing.get(key) === own) state.refreshing.delete(key);
			}
		},
		logger,
	);
};

const loadAndStore = <T>(
	options: SwrOptions<T>,
	state: StoreState,
): Promise<T | null> => {
	const { kv, ctx, key, load, logger } = options;
	// Starting on a later microtask means a synchronous throw cannot run the
	// cleanup before the promise is registered.
	const pending: Promise<T | null> = Promise.resolve()
		.then(load)
		.then((fresh) => {
			if (fresh === null || fresh === undefined) return null;
			runInBackground(
				ctx,
				"stale-while-revalidate write",
				() => kvSwrPut(kv, key, fresh, options),
				logger,
			);
			return fresh;
		})
		.finally(() => {
			// Only our own entry: a waiter may have replaced it after the deadline.
			if (state.loading.get(key) === pending) state.loading.delete(key);
		});
	state.loading.set(key, pending);
	return pending;
};

/**
 * Stale-while-revalidate over KV. A fresh value is returned as it is; a stale one
 * is returned at once and refreshed in the background, and a failed refresh keeps
 * it. On a miss the value is loaded, once per key in this isolate.
 */
export const withSwr = async <T>(options: SwrOptions<T>): Promise<T | null> => {
	const {
		kv,
		key,
		logger,
		waiterDeadlineMs = DEFAULT_WAITER_DEADLINE_MS,
	} = options;
	const state = stateOf(kv);

	const cached = await kvSwrGet<T>(kv, key);
	if (cached) {
		if (cached.isStale) refresh(options, state);
		return cached.data;
	}

	let shared = state.loading.get(key);
	for (let followed = 1; shared; followed++) {
		const outcome = await withDeadline(shared, waiterDeadlineMs);
		if (outcome.kind === "value") return outcome.value as T | null;
		const last = followed === MAX_SHARED_LOADS;
		if (
			outcome.kind === "error" &&
			(last || isUpstreamFailure(outcome.error))
		) {
			throw outcome.error;
		}
		(logger ?? defaultLogger()).warn(
			`[stale-while-revalidate] shared load ${outcome.kind === "timeout" ? "timed out" : "failed"}, trying again`,
		);
		// The first waiter to give up on a load replaces it; the others follow.
		if (state.loading.get(key) === shared) {
			state.loading.delete(key);
			break;
		}
		if (last) break;
		shared = state.loading.get(key);
	}

	return loadAndStore(options, state);
};

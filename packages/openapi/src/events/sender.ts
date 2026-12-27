// Signs and delivers one event. Storing and scheduling are the application's.

import { retryAfterMs } from "../client/fetch/retry-after";

import { type CloudEvent, EVENT_MEDIA_TYPE, serializeEvent } from "./envelope";
import type { EventSigner } from "./keys";
import { readLimited } from "./read-limited";
import {
	checkRetryInput,
	DEFAULT_RETRY_POLICY,
	type DeliveryOutcome,
	type DeliveryState,
	nextAttemptAt,
	type RetryPolicy,
} from "./retry";
import { signRequest } from "./signature";
import { canonicalWebhookUrl } from "./url";

/**
 * Who events belong to: one tenant, or `global` where there are no tenants or
 * for events that concern nobody in particular. It is never left out.
 */
export type EventScope = "global" | { readonly tenant: string };

/**
 * Where events wait to be sent. `append` must save them in the transaction of
 * the change they describe: no change without its event, no event without its
 * change. Keep the scope with each: an endpoint gets only the events of its own
 * scope, and picking those endpoints is the task of the application. The
 * package ships no store and no outbox.
 */
export interface Outbox<Transaction = unknown> {
	readonly append: (
		events: readonly CloudEvent<unknown>[],
		scope: EventScope,
		transaction: Transaction,
	) => Promise<void>;
}

export interface DeliverOptions {
	/** Accept `http` and `localhost`, for development only. */
	readonly allowHttp?: boolean;
	/**
	 * Says whether the address may be called. The package cannot know where a
	 * name leads, so refuse private, loopback and link-local addresses here.
	 */
	readonly checkTarget: (url: URL) => boolean | Promise<boolean>;
	readonly event: CloudEvent<unknown>;
	readonly fetch: (request: Request) => Promise<Response>;
	/** For tests. */
	readonly now?: () => Date;
	readonly policy?: RetryPolicy;
	/** Signs anew at every attempt. */
	readonly signer: EventSigner;
	/** The `state` of the previous result. Left out at the first attempt. */
	readonly state?: DeliveryState | undefined;
	readonly timeoutMs?: number;
	readonly url: string;
}

export interface DeliveryResult {
	readonly durationMs: number;
	/** Name of a failure without an answer. Never its message, which could hold a secret. */
	readonly error?: string;
	/** At most 200 characters of a failed answer, without control characters, escaped for HTML. */
	readonly extract?: string;
	/** ISO 8601. Left out when delivered, or when no more attempts are due. */
	readonly nextAttemptAt?: string;
	readonly outcome: DeliveryOutcome;
	/** The HTTP status, when there was an answer. */
	readonly responseStatus?: number;
	/** Save it and give it to the next attempt. */
	readonly state: DeliveryState;
	/** `failed` is final. `disableEndpoint` follows a 410. */
	readonly status: "delivered" | "failed" | "pending";
	/** Disable the address and tell its owner. */
	readonly disableEndpoint: boolean;
}

const MAX_RESPONSE_BYTES = 4096;

const toOutcome = (status: number): DeliveryOutcome => {
	if (status >= 200 && status < 300) {
		return "delivered";
	}
	if (status === 410) {
		return "gone";
	}
	if (status === 401) {
		return "unauthorized";
	}
	if (status === 429 || status === 503) {
		return "throttled";
	}
	// Redirects are not followed, so they are a wrong setup like the other 4xx.
	return status >= 500 ? "server_error" : "rejected";
};

const ENTITIES: Readonly<Record<string, string>> = {
	'"': "&quot;",
	"&": "&amp;",
	"'": "&#039;",
	"<": "&lt;",
	">": "&gt;",
};

const toExtract = (bytes: Uint8Array): string =>
	Array.from(new TextDecoder().decode(bytes.subarray(0, 800)))
		.slice(0, 200)
		.join("")
		.replaceAll(/\p{C}+/gu, " ")
		.replaceAll(/["&'<>]/gu, (character) => ENTITIES[character] ?? "");

interface Answer {
	readonly error?: string;
	readonly extract?: string;
	readonly outcome: DeliveryOutcome;
	readonly responseStatus?: number;
	readonly retryAfterSeconds?: number | undefined;
}

const send = async (
	{
		allowHttp = false,
		checkTarget,
		event,
		fetch: call,
		signer,
		timeoutMs = 10_000,
		url,
	}: DeliverOptions,
	now: Date,
): Promise<Answer> => {
	const targetUri = canonicalWebhookUrl(url, { allowHttp });
	if (targetUri === undefined || !(await checkTarget(new URL(targetUri)))) {
		return { outcome: "unsafe_target" };
	}
	const body = new TextEncoder().encode(serializeEvent(event));
	const headers = await signRequest({
		body,
		contentType: EVENT_MEDIA_TYPE,
		created: now,
		method: "POST",
		signer,
		targetUri,
	});
	const controller = new AbortController();
	let timer: ReturnType<typeof setTimeout> | undefined;
	// Also for a `fetch` that does not follow the signal.
	const expired = new Promise<never>((_resolve, reject) => {
		timer = setTimeout(() => {
			controller.abort();
			const error = new Error("The receiver did not answer in time.");
			error.name = "TimeoutError";
			reject(error);
		}, timeoutMs);
	});

	try {
		let response: Response;
		try {
			response = await Promise.race([
				call(
					new Request(targetUri, {
						body,
						headers: { ...headers },
						method: "POST",
						redirect: "manual",
						signal: controller.signal,
					}),
				),
				expired,
			]);
		} catch (error) {
			return {
				error: error instanceof Error ? error.name : "Error",
				outcome: "no_answer",
			};
		}
		// A browser hides a redirect it did not follow behind status 0: rejected.
		const outcome = toOutcome(response.status);
		let extract = "";
		if (outcome !== "delivered") {
			try {
				const { bytes } = await Promise.race([
					readLimited(response.body, MAX_RESPONSE_BYTES),
					expired,
				]);
				extract = toExtract(bytes);
			} catch {
				// The status is enough to decide.
			}
		} else {
			response.body?.cancel().catch(() => undefined);
		}
		const retryAfter =
			outcome === "throttled"
				? retryAfterMs(response, now.getTime())
				: undefined;
		return {
			outcome,
			responseStatus: response.status,
			...(extract ? { extract } : undefined),
			retryAfterSeconds:
				retryAfter === undefined ? undefined : Math.ceil(retryAfter / 1000),
		};
	} finally {
		clearTimeout(timer);
	}
};

/**
 * Signs one event, delivers it with the given `fetch`, and says what happened
 * and when to try again. It does not throw for a failed delivery. The result
 * is plain JSON: save it, and give its `state` back.
 *
 * It does not protect against addresses typed by customers that point into an
 * internal network. Check them in `checkTarget`, and in `fetch` where the
 * runtime can choose the address it connects to.
 *
 * @throws {TypeError} Before anything is sent, when `checkTarget` is missing, or
 * `state` or `policy` is not usable.
 * @example
 * const result = await deliverEvent({
 *   checkTarget: isPublicAddress,
 *   event,
 *   fetch,
 *   signer,
 *   state: saved,
 *   url: "https://hooks.example.com/notes",
 * });
 */
export const deliverEvent = async (
	options: DeliverOptions,
): Promise<DeliveryResult> => {
	const previous = options.state;
	const policy = options.policy ?? DEFAULT_RETRY_POLICY;
	checkRetryInput(previous, policy);
	// The types require it; a caller without them must not send unchecked.
	if (typeof options.checkTarget !== "function") {
		throw new TypeError("`checkTarget` is required.");
	}
	const clock = options.now ?? (() => new Date());
	const started = clock();
	let answer: Answer;
	try {
		answer = await send(options, started);
	} catch (error) {
		answer = {
			error: error instanceof Error ? error.name : "Error",
			outcome: "internal_error",
		};
	}
	const ended = clock();
	const { retryAfterSeconds, ...result } = answer;
	const { outcome } = result;
	// Only an answer ends a row of 401s: silence says nothing about the key.
	const unauthorizedSince =
		outcome === "unauthorized"
			? (previous?.unauthorizedSince ?? started.toISOString())
			: result.responseStatus === undefined
				? previous?.unauthorizedSince
				: undefined;
	const state: DeliveryState = {
		attempts: (previous?.attempts ?? 0) + 1,
		clientErrors:
			(previous?.clientErrors ?? 0) +
			(outcome === "rejected" || outcome === "unsafe_target" ? 1 : 0),
		firstAttemptAt: previous?.firstAttemptAt ?? started.toISOString(),
		...(unauthorizedSince ? { unauthorizedSince } : undefined),
	};
	const next = nextAttemptAt(outcome, state, {
		now: ended,
		policy,
		retryAfterSeconds,
	});
	const failed = next ? "pending" : "failed";

	return {
		...result,
		disableEndpoint: outcome === "gone",
		durationMs: ended.getTime() - started.getTime(),
		...(next ? { nextAttemptAt: next } : undefined),
		state,
		status: outcome === "delivered" ? "delivered" : failed,
	};
};

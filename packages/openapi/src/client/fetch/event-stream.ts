import { abortReason, discard, ignore, untilAbort } from "./abort";
import { anySignal } from "./any-signal";
import { createEventStreamParser } from "./event-stream-parser";
import type { ByteReader } from "./follow-body";
import { isPositionExpired } from "./position-expired";
import { retryAfterMs } from "./retry-after";
import { type ClientRuntime, defaultRuntime } from "./runtime";
import type { Fetch } from "./types";

/** What the reader yields. */
export type StreamItem =
	| {
			readonly data: string;
			/** The event's type, `message` when the server named none. */
			readonly event: string;
			/** The newest id seen up to this event. */
			readonly id: string;
			readonly type: "event";
	  }
	/** Events were lost. Load the data again: new events are already arriving. */
	| { readonly type: "reset" };

/** How to read one event stream. */
export interface EventStreamOptions {
	/** Defaults to the runtime's. A `fetch` from `createFetch` adds sign-in. */
	readonly fetch?: Fetch;
	readonly headers?: RequestInit["headers"];
	/** Silence after which a connection counts as broken. Defaults to 45 s. */
	readonly idleMs?: number;
	/**
	 * Whether an answer means that the position sent as `Last-Event-ID` is too
	 * old. Asked only when one was sent. It gets a copy of the answer: read the
	 * body only of an error answer, never of a stream. Defaults to
	 * `isPositionExpired`.
	 */
	readonly isPositionTooOld?: (
		response: Response,
	) => boolean | Promise<boolean>;
	/** Continues from an earlier reading. */
	readonly lastEventId?: string;
	/** See `createEventStreamParser`. A larger event ends the reading. */
	readonly maxEventSize?: number;
	/** The longest wait between tries. Defaults to 30 s. */
	readonly maxReconnectMs?: number;
	/** How many delivered ids are kept to drop repeats. Defaults to 1000. */
	readonly maxRememberedIds?: number;
	/** A number from 0 up to 1, for the jitter. */
	readonly random?: () => number;
	/** The first wait, until the server sends `retry`. Defaults to 1 s. */
	readonly reconnectMs?: number;
	readonly runtime?: ClientRuntime;
	/** Ends the reading: the iterator throws the signal's reason. */
	readonly signal?: AbortSignal;
}

/** The server answered in a way that trying again will not change. */
export class EventStreamError extends Error {
	override readonly name = "EventStreamError";
	readonly response: Response;

	constructor(response: Response) {
		super(`No event stream: status ${response.status}.`);
		this.response = response;
	}
}

const RECONNECT_STATUSES = [408, 429, 500, 502, 503, 504];

/** Workerd takes any text as a header value and sends it as UTF-8. */
const takesText = (): boolean => {
	try {
		return new Headers([["x", "\u20ac"]]).has("x");
	} catch {
		return false;
	}
};

/**
 * The id as WHATWG sends it, encoded as UTF-8. Elsewhere a header value holds
 * bytes, so each byte is given as one character.
 */
const headerValue = (id: string): string =>
	takesText()
		? id
		: Array.from(new TextEncoder().encode(id), (byte) =>
				String.fromCharCode(byte),
			).join("");

/**
 * Reads server-sent events and reconnects by itself. An event whose own `id` was
 * already delivered is dropped, so the server should give every event an id.
 * When the position is too old it reconnects without one and yields `reset` once
 * that stream has answered, before its events. Status 204 ends the reading.
 *
 * @throws {EventStreamError} When the answer is not an event stream and not a
 * passing failure, or the `fetch` gives no streaming body.
 *
 * @throws {EventTooLargeError} When a line or event passes `maxEventSize`.
 *
 * @example
 * for await (const item of readEventStream(url, { fetch: smartFetch })) {
 *   if (item.type === "reset") await reload();
 * }
 */
export async function* readEventStream(
	url: string | URL,
	{
		fetch: customFetch,
		headers,
		idleMs = 45_000,
		isPositionTooOld = isPositionExpired,
		lastEventId: from = "",
		maxEventSize,
		maxReconnectMs = 30_000,
		maxRememberedIds = 1000,
		random = Math.random,
		reconnectMs = 1000,
		runtime = defaultRuntime,
		signal = new AbortController().signal,
	}: EventStreamOptions = {},
): AsyncGenerator<StreamItem, void, undefined> {
	/** Delivered ids, oldest first. */
	const delivered = new Set<string>();
	let lastEventId = from;
	let serverRetry: number | undefined;
	let failures = 0;
	/** Events were lost and the app has not been told yet. */
	let resetDue = false;

	const isRepeat = (id: string | undefined): boolean => {
		if (!id) {
			return false;
		}

		if (delivered.has(id)) {
			return true;
		}

		delivered.add(id);

		for (const oldest of delivered) {
			if (delivered.size <= maxRememberedIds) {
				break;
			}

			delivered.delete(oldest);
		}

		return false;
	};

	const stopIfAborted = (): void => {
		if (signal.aborted) {
			throw abortReason(signal);
		}
	};

	for (;;) {
		stopIfAborted();
		const broken = new AbortController();
		const link = anySignal(signal, broken.signal);
		let response: Response | undefined;
		let reader: ByteReader | undefined;
		let asked = 0;
		let received = false;
		/** The answer goes to the caller in an error, body and all. */
		let refused = false;

		/** Waits for the server, but not through more than `idleMs` of silence. */
		const alive = async <Value>(work: Promise<Value>): Promise<Value> => {
			const heard = new AbortController();
			runtime.sleep(idleMs, heard.signal).then(() => {
				if (!heard.signal.aborted) {
					broken.abort(new Error(`Silent for ${idleMs} ms.`));
				}
			}, ignore);

			try {
				return await untilAbort(work, link.signal);
			} finally {
				heard.abort();
			}
		};

		try {
			const request = new Request(String(url), {
				headers: headers ?? {},
				signal: link.signal,
			});
			request.headers.set("accept", "text/event-stream");

			if (lastEventId) {
				request.headers.set("last-event-id", headerValue(lastEventId));
			}

			const send = customFetch ?? runtime.fetch;
			const work = send(request);

			try {
				// one connection at a time
				response = await alive(work);
			} catch {
				work.then(discard, ignore);
				stopIfAborted();
			}

			let tooOld = false;

			if (response && lastEventId) {
				const copy = response.clone();
				tooOld = await alive(Promise.resolve(isPositionTooOld(copy)));
				discard(copy);
			}

			if (tooOld) {
				lastEventId = "";
				delivered.clear();
				resetDue = true;
			} else if (response) {
				if (response.status === 204) {
					if (resetDue) {
						yield { type: "reset" };
					}

					return;
				}

				if (RECONNECT_STATUSES.includes(response.status)) {
					asked = retryAfterMs(response, runtime.now()) ?? 0;
				} else if (
					response.body &&
					response.status === 200 &&
					response.headers
						.get("content-type")
						?.toLowerCase()
						.startsWith("text/event-stream")
				) {
					reader = response.body.getReader();
					const parser = createEventStreamParser({
						lastEventId,
						...(maxEventSize === undefined ? {} : { maxEventSize }),
					});

					if (resetDue) {
						resetDue = false;
						yield { type: "reset" };
						stopIfAborted();
					}

					while (reader) {
						// bytes arrive in order
						const chunk = await alive(reader.read()).catch(() => undefined);
						stopIfAborted();

						if (!chunk?.value) {
							break;
						}

						received ||= chunk.value.byteLength > 0;
						const events = parser.push(chunk.value);
						serverRetry = parser.retry() ?? serverRetry;

						for (const { data, event, id, lastEventId: newest } of events) {
							if (!isRepeat(id)) {
								yield { data, event, id: newest, type: "event" };
								stopIfAborted();
							}
						}

						lastEventId = parser.lastEventId();
					}
				} else {
					refused = true;
					throw new EventStreamError(response);
				}
			}
		} finally {
			if (reader) {
				reader.cancel().catch(ignore);
			} else if (!refused) {
				discard(response);
			}

			if (!refused) {
				broken.abort();
			}

			link.unlink();
		}

		failures = received ? 0 : failures + 1;
		const base = serverRetry ?? reconnectMs;
		const ceiling = Math.min(
			maxReconnectMs,
			Math.max(base, reconnectMs) * 2 ** Math.max(0, failures - 1),
		);
		const backoff =
			failures > 1 ? base + random() * Math.max(0, ceiling - base) : base;

		// waits before reconnecting
		await runtime.sleep(Math.max(asked, backoff), signal);
	}
}

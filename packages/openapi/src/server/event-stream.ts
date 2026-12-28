import type { EventSourceInput, StreamPosition } from "../index";

/** One event to send. */
export interface ServerEvent {
	readonly data: unknown;
	/** Unique and not empty: callers resume from it and drop repeats by it. */
	readonly id: string;
	readonly type?: string | undefined;
}

export interface EventStreamOptions {
	/** Time between the comments that keep the connection open. Defaults to 15 seconds. */
	readonly heartbeatMs?: number;
	/** Receives a failure of the source. The connection then ends. */
	readonly onError?: (error: unknown) => void;
	/** The request being answered, for `Last-Event-ID` and to stop when the caller leaves. */
	readonly request: Request;
}

const HEARTBEAT_MS = 15_000;
const LINE_BREAK = /[\r\n\0]/u;

const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/**
 * The `Last-Event-ID` of a request. A caller sends it as UTF-8 bytes, as the
 * HTML standard says, and runtimes give each byte of a header as one character.
 */
export const readLastEventId = (request: Request): string | undefined => {
	const value = request.headers.get("last-event-id");

	if (value === null) {
		return undefined;
	}

	const bytes = Uint8Array.from(value, (character) => character.charCodeAt(0));

	// A runtime that already decoded it leaves characters that are not bytes.
	if (bytes.some((byte, index) => byte !== value.charCodeAt(index))) {
		return value;
	}

	try {
		return utf8.decode(bytes);
	} catch {
		return value;
	}
};

/** Whether an item of a source only tells the position of the stream. */
export const isPosition = (
	item: ServerEvent | StreamPosition,
): item is StreamPosition => !("data" in item) && item.type === undefined;

const encodeEvent = (item: ServerEvent | StreamPosition): string => {
	const { id, type } = item;

	// An empty id would make the caller forget its position.
	if (!id) {
		throw new Error(`Expected every event to have an id, found "${id}".`);
	}

	for (const value of [id, type]) {
		if (value !== undefined && LINE_BREAK.test(value)) {
			throw new Error(
				`Expected an event id and type on one line, found ${JSON.stringify(value)}.`,
			);
		}
	}

	return [
		`id: ${id}`,
		...(type === undefined ? [] : [`event: ${type}`]),
		// JSON has no line breaks outside strings, where they are escaped.
		// Without data, a caller records the id and reports no event.
		...(isPosition(item)
			? []
			: [`data: ${JSON.stringify(item.data) ?? "null"}`]),
		"",
		"",
	].join("\n");
};

/**
 * Answers with Server-Sent Events. A comment is sent at intervals, so proxies and
 * callers know the connection is alive. When the `Last-Event-ID` of the request
 * is older than what you keep, do not call this: answer 410 with
 * `builtInErrors.positionExpired`.
 *
 * Make the source start with a {@link StreamPosition}: it is sent as soon as the
 * stream is accepted. It is left out when the request has a `Last-Event-ID`,
 * because the caller already knows where it is. A source that gives no starting
 * position leaves a caller that loses the connection before the first event
 * unable to notice what it missed.
 *
 * @example
 * return createEventStream(async function* ({ lastEventId }) {
 *   const position = lastEventId ?? (await latestEventId());
 *   yield { id: position };
 *   yield* readEventsAfter(position);
 * }, { request });
 */
export const createEventStream = (
	source: EventSourceInput<ServerEvent | StreamPosition>,
	{ heartbeatMs = HEARTBEAT_MS, onError, request }: EventStreamOptions,
): Response => {
	const stopped = new AbortController();
	const encoder = new TextEncoder();
	const lastEventId = readLastEventId(request);
	let first = true;
	let iterator: AsyncIterator<ServerEvent | StreamPosition> | undefined;
	let timer: ReturnType<typeof setInterval> | undefined;

	const stop = (): void => {
		clearInterval(timer);
		stopped.abort();
		request.signal.removeEventListener("abort", stop);
		// Not awaited: a source waiting for its next event answers only when that arrives.
		iterator?.return?.().catch((error: unknown) => onError?.(error));
		iterator = undefined;
	};

	const read = async () => {
		let next = await iterator?.next();

		// The position the caller sent is ahead of nothing: a new one would skip events.
		if (first && lastEventId && next && !next.done && isPosition(next.value)) {
			next = await iterator?.next();
		}

		first = false;

		return next;
	};

	const body = new ReadableStream<Uint8Array>({
		cancel: stop,
		pull: async (controller) => {
			try {
				const next = await read();

				if (stopped.signal.aborted) {
					// The caller left while the source was busy.
					try {
						controller.close();
					} catch {
						// Already cancelled.
					}
				} else if (!next || next.done) {
					stop();
					controller.close();
				} else {
					controller.enqueue(encoder.encode(encodeEvent(next.value)));
				}
			} catch (error) {
				stop();
				onError?.(error);
				controller.error(error);
			}
		},
		start: (controller) => {
			// An aborted signal tells no listener, so nothing would ever stop.
			if (request.signal.aborted) {
				stopped.abort();
				controller.close();
				return;
			}

			const events =
				typeof source === "function"
					? source({
							lastEventId,
							signal: stopped.signal,
						})
					: source;
			iterator = events[Symbol.asyncIterator]();
			request.signal.addEventListener("abort", stop);
			timer = setInterval(() => {
				// A caller that does not read needs no more comments.
				if ((controller.desiredSize ?? 0) > 0) {
					controller.enqueue(encoder.encode(":\n\n"));
				}
			}, heartbeatMs);
		},
	});

	return new Response(body, {
		headers: {
			"cache-control": "no-store",
			"content-type": "text/event-stream",
		},
	});
};

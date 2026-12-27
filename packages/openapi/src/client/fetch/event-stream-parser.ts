/** One event, as the WHATWG rules for server-sent events define it. */
export interface ServerSentEvent {
	/** The data lines, joined with a line feed. */
	readonly data: string;
	/** The `event` field, or `message`. */
	readonly event: string;
	/** The `id` of this event itself. Missing when it had none. */
	readonly id?: string;
	/** The newest `id` seen up to this event. */
	readonly lastEventId: string;
}

/** A line or an event is larger than the parser accepts. */
export class EventTooLargeError extends Error {
	override readonly name = "EventTooLargeError";
	readonly maxEventSize: number;

	constructor(maxEventSize: number) {
		super(`An event is longer than ${maxEventSize} characters.`);
		this.maxEventSize = maxEventSize;
	}
}

/** Turns the bytes of one connection into events. */
export interface EventStreamParser {
	/** What a reconnection sends as `Last-Event-ID`. */
	readonly lastEventId: () => string;
	/**
	 * The events completed by these bytes.
	 *
	 * @throws {EventTooLargeError} After which the parser is of no more use.
	 */
	readonly push: (chunk: Uint8Array) => ServerSentEvent[];
	/** The reconnection time the server asked for. */
	readonly retry: () => number | undefined;
}

const LINE_END = /\r\n|\r|\n/u;
const DIGITS = /^\d+$/u;
/** Far above any reasonable event, and still small enough to hold. */
const MAX_EVENT_SIZE = 8_388_608;

/**
 * Makes a parser for one connection. What is unfinished when the connection ends
 * is dropped.
 *
 * @param lastEventId The id kept from an earlier connection.
 * @param maxEventSize The most characters of one line, or of the data of one
 * event together with the line being read. Defaults to 8 Mi.
 */
export const createEventStreamParser = ({
	lastEventId = "",
	maxEventSize = MAX_EVENT_SIZE,
}: {
	readonly lastEventId?: string;
	readonly maxEventSize?: number;
} = {}): EventStreamParser => {
	// Removes one leading byte order mark, as the rules require.
	const decoder = new TextDecoder();
	let line = "";
	let skipLineFeed = false;
	let data: string[] = [];
	/** Characters kept for the event being built, one more for each line. */
	let held = 0;
	let type = "";
	let idBuffer = lastEventId;
	let ownId: string | undefined;
	let last = lastEventId;
	let retry: number | undefined;

	const dispatch = (events: ServerSentEvent[]): void => {
		last = idBuffer;

		if (data.length > 0) {
			const joined = data.join("\n");
			events.push({
				data: joined,
				event: type || "message",
				lastEventId: last,
				...(ownId === undefined ? {} : { id: ownId }),
			});
		}

		data = [];
		held = 0;
		type = "";
		ownId = undefined;
	};

	const limit = (length: number): void => {
		if (held + length > maxEventSize) {
			throw new EventTooLargeError(maxEventSize);
		}
	};

	const read = (text: string, events: ServerSentEvent[]): void => {
		if (text === "") {
			dispatch(events);
			return;
		}

		const colon = text.indexOf(":");

		if (colon === 0) {
			return;
		}

		const field = colon === -1 ? text : text.slice(0, colon);
		let value = colon === -1 ? "" : text.slice(colon + 1);

		if (value.startsWith(" ")) {
			value = value.slice(1);
		}

		if (field === "data") {
			data.push(value);
			held += value.length + 1;
		} else if (field === "event") {
			type = value;
		} else if (field === "id" && !value.includes("\0")) {
			idBuffer = value;
			ownId = value;
		} else if (field === "retry" && DIGITS.test(value)) {
			retry = Number(value);
		}
	};

	return {
		lastEventId: () => last,
		push: (chunk) => {
			let text = decoder.decode(chunk, { stream: true });
			const events: ServerSentEvent[] = [];

			if (text === "") {
				return events;
			}

			// The second half of a CR LF pair that was cut in two.
			if (skipLineFeed && text.startsWith("\n")) {
				text = text.slice(1);
			}

			skipLineFeed = text.endsWith("\r");
			const [head = "", ...rest] = text.split(LINE_END);
			line += head;

			for (const next of rest) {
				limit(line.length);
				read(line, events);
				line = next;
			}

			limit(line.length);

			return events;
		},
		retry: () => retry,
	};
};

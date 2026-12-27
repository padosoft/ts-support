// CloudEvents 1.0 in its JSON format, read strictly.

import type { EventData, EventDefinition } from "../event-definition";
import { type SchemaInput, validateSchema } from "../schema";

/** Media type of one event in a request body. */
export const EVENT_MEDIA_TYPE = "application/cloudevents+json";
/** Media type of a list of events in a request body. */
export const BATCH_MEDIA_TYPE = "application/cloudevents-batch+json";
/** Most events a batch may hold, unless said otherwise. */
export const DEFAULT_MAX_BATCH = 100;

/**
 * One event. The names are those of the wire, so `JSON.stringify` gives the
 * envelope, except that `extensions` are written next to the other attributes
 * by {@link serializeEvent}.
 */
export interface CloudEvent<Data = Readonly<Record<string, unknown>>> {
	/** Id of the event that directly caused this one. */
	readonly causationid?: string;
	/** The same for everything that started from one cause. */
	readonly correlationid?: string;
	readonly data?: Data;
	readonly datacontenttype?: string;
	readonly dataschema?: string;
	/** Attributes this toolkit does not know. */
	readonly extensions?: Readonly<Record<string, boolean | number | string>>;
	/** Raised by one each time an event causes another across systems. */
	readonly hopcount: number;
	/** With `source`, names the event. */
	readonly id: string;
	readonly source: string;
	readonly specversion: "1.0";
	readonly subject?: string;
	/** RFC 3339. */
	readonly time?: string;
	/** Ends in the version, such as `.v1`. */
	readonly type: string;
}

/** Why an event was refused: where, and which rule. No values are repeated. */
export interface EventIssue {
	readonly path: string;
	readonly rule: string;
}

/** Thrown for an event that is not well formed. */
export class InvalidEventError extends Error {
	readonly issues: readonly EventIssue[];

	/** Carries every issue found. */
	constructor(issues: readonly EventIssue[]) {
		super(
			`Invalid event: ${issues.map(({ path, rule }) => `${path} ${rule}`).join("; ")}.`,
		);
		this.name = "InvalidEventError";
		this.issues = issues;
	}
}

const fail = (path: string, rule: string): never => {
	throw new InvalidEventError([{ path, rule }]);
};

const KNOWN = new Set([
	"specversion",
	"id",
	"source",
	"type",
	"subject",
	"time",
	"datacontenttype",
	"dataschema",
	"correlationid",
	"causationid",
	"hopcount",
	"data",
	"data_base64",
]);

/** CloudEvents integers are 32 bits, signed. */
const MIN_INTEGER = -2_147_483_648;
const MAX_INTEGER = 2_147_483_647;
/** How deep a body may nest, as in the PHP package. */
const MAX_DEPTH = 64;

const TEXT = /^[^\p{Cc}\p{Surrogate}]+$/u;
const URI_REFERENCE =
	/^(?:[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=]|%[0-9A-Fa-f]{2})+$/u;
const ABSOLUTE_URI = /^[A-Za-z][A-Za-z0-9+.-]*:[^\t\n\v\f\r #]*$/u;
const JSON_MEDIA_TYPE =
	/^[A-Za-z0-9_.+-]+\/(?:[Jj][Ss][Oo][Nn]|[A-Za-z0-9_.+-]+\+[Jj][Ss][Oo][Nn])(?:[\t\n\v\f\r ]*;[ -~]*)?$/u;
const TIMESTAMP =
	/^(\d{4})-(\d\d)-(\d\d)[Tt](?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:[Zz]|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/u;

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const isDate = (text: string): boolean => {
	const [, year, month, day] = (TIMESTAMP.exec(text) ?? []).map(Number);
	if (year === undefined || month === undefined || day === undefined) {
		return false;
	}
	const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
	const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
	// PHP's `checkdate` has no year 0.
	return year >= 1 && day >= 1 && day <= (days[month - 1] ?? 0);
};

/** Refuses an event that breaks a rule of the format. */
const checkEvent = (event: CloudEvent<unknown>): void => {
	const texts = {
		id: event.id,
		source: event.source,
		type: event.type,
		subject: event.subject,
		dataschema: event.dataschema,
		correlationid: event.correlationid,
		causationid: event.causationid,
	};
	for (const [name, value] of Object.entries(texts)) {
		if (value !== undefined && !TEXT.test(value)) {
			fail(name, "must be a non-empty string without control characters");
		}
	}
	if (!URI_REFERENCE.test(event.source)) {
		fail("source", "must be a URI reference");
	}
	if (event.dataschema !== undefined && !ABSOLUTE_URI.test(event.dataschema)) {
		fail("dataschema", "must be an absolute URI");
	}
	if (
		event.datacontenttype !== undefined &&
		!JSON_MEDIA_TYPE.test(event.datacontenttype)
	) {
		fail("datacontenttype", "must be a JSON media type");
	}
	if (event.time !== undefined && !isDate(event.time)) {
		fail("time", "must be an RFC 3339 timestamp");
	}
	if (
		!Number.isInteger(event.hopcount) ||
		event.hopcount < 0 ||
		event.hopcount > MAX_INTEGER
	) {
		fail("hopcount", "must be a non-negative integer");
	}
	for (const [name, value] of Object.entries(event.extensions ?? {})) {
		if (
			typeof value === "number" &&
			!(Number.isInteger(value) && value >= MIN_INTEGER && value <= MAX_INTEGER)
		) {
			fail("extensions", "integers must fit 32 bits, signed");
		}
		if (!/^[a-z0-9]+$/u.test(name) || KNOWN.has(name)) {
			fail(
				"extensions",
				"must use lower-case letters and digits, not a known name",
			);
		}
	}
};

/** A UUID version 7 (RFC 9562): the time first, so ids sort by age. */
const uuid7 = (milliseconds: number): string => {
	const bytes = crypto.getRandomValues(new Uint8Array(16));
	let rest = milliseconds;
	for (let index = 5; index >= 0; index -= 1) {
		bytes[index] = rest % 256;
		rest = Math.floor(rest / 256);
	}
	bytes[6] = ((bytes[6] ?? 0) % 16) + 0x70;
	bytes[8] = ((bytes[8] ?? 0) % 64) + 0x80;
	const hex = Array.from(bytes, (byte) =>
		byte.toString(16).padStart(2, "0"),
	).join("");
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};

/** The `{name}` parts of a source. */
export type SourceParams<Source extends string> =
	Source extends `${string}{${infer Name}}${infer Rest}`
		? Name | SourceParams<Rest>
		: never;

export type CreateEventOptions<Event extends EventDefinition> = {
	/** The event that led to this one. Its correlation is copied and its hop count raised. */
	readonly causedBy?: CloudEvent<unknown> | undefined;
	readonly data: SchemaInput<Event["def"]["data"]>;
	/** Address of the JSON Schema of `data`. */
	readonly dataschema?: string;
	/** Left out, a new UUID version 7. */
	readonly id?: string;
	/** What in the source the event is about. */
	readonly subject?: string;
	/** Left out, now. */
	readonly time?: Date;
} & ([SourceParams<Event["def"]["source"]>] extends [never]
	? { readonly params?: Readonly<Record<string, string>> }
	: {
			/** A value for each `{name}` of the source. */
			readonly params: Readonly<
				Record<SourceParams<Event["def"]["source"]>, string>
			>;
		});

/**
 * Makes an event of a definition. `data` is validated, and what the schema
 * parses is sent.
 *
 * @throws {InvalidEventError} When the data does not match or an attribute is not well formed.
 * @example
 * const event = await createEvent(noteSaved, {
 *   data: { id: "a" },
 *   params: { workspace: "home" },
 * });
 */
export const createEvent = async <Event extends EventDefinition>(
	definition: Event,
	options: CreateEventOptions<Event>,
): Promise<CloudEvent<EventData<Event>>> => {
	const { causedBy, data, dataschema, subject, time = new Date() } = options;
	const params: Readonly<Record<string, string>> = options.params ?? {};
	const result = await validateSchema(definition.def.data, data);

	if (result.issues) {
		throw new InvalidEventError(
			result.issues.map(({ message, path }) => ({
				path: path === "" ? "data" : `data.${path}`,
				rule: message,
			})),
		);
	}
	if (!isObject(result.value)) {
		fail("data", "must be an object");
	}

	const source = definition.def.source.replaceAll(
		/\{([A-Za-z][A-Za-z0-9]*)\}/gu,
		(_match, name: string) => {
			const value = Object.hasOwn(params, name) ? params[name] : undefined;
			return value
				? encodeURIComponent(value)
				: fail("source", `needs a value for "${name}"`);
		},
	);
	const id = options.id ?? uuid7(Date.now());
	const event: CloudEvent<EventData<Event>> = {
		specversion: "1.0",
		id,
		source,
		type: definition.wireType,
		...(subject === undefined ? undefined : { subject }),
		time: time.toISOString().replace(".000Z", "Z"),
		datacontenttype: "application/json",
		...(dataschema === undefined ? undefined : { dataschema }),
		correlationid: causedBy ? (causedBy.correlationid ?? causedBy.id) : id,
		...(causedBy ? { causationid: causedBy.id } : undefined),
		hopcount: causedBy ? causedBy.hopcount + 1 : 0,
		// SAFETY: validated by this schema just above, so it has the schema's output type.
		data: result.value as EventData<Event>,
	};
	checkEvent(event);

	return event;
};

const toWire = ({
	data,
	extensions,
	...attributes
}: CloudEvent<unknown>): Record<string, unknown> => {
	checkEvent({ ...attributes, ...(extensions ? { extensions } : undefined) });
	return {
		...attributes,
		...extensions,
		...(data === undefined ? undefined : { data }),
	};
};

/**
 * Writes one event as JSON.
 *
 * @throws {InvalidEventError} When an attribute is not well formed.
 */
export const serializeEvent = (event: CloudEvent<unknown>): string =>
	JSON.stringify(toWire(event));

/**
 * Writes a list of events as JSON.
 *
 * @throws {InvalidEventError} When an attribute is not well formed.
 */
export const serializeBatch = (
	events: readonly CloudEvent<unknown>[],
): string => JSON.stringify(events.map(toWire));

/** Refuses deep nesting and text that is half of a surrogate pair. */
const checkShape = (value: unknown, depth: number): void => {
	if (typeof value === "string") {
		if (/\p{Surrogate}/u.test(value)) {
			fail("$", "must be valid JSON");
		}
		return;
	}
	if (typeof value !== "object" || value === null) {
		return;
	}
	if (depth > MAX_DEPTH) {
		fail("$", "must be valid JSON");
	}
	for (const [name, child] of Object.entries(value)) {
		checkShape(name, depth);
		checkShape(child, depth + 1);
	}
};

/** Parses a body as JSON, within the limits of an event. For the receiver. */
export const decodeJson = (body: Uint8Array | string): unknown => {
	let value: unknown;
	try {
		const text =
			typeof body === "string"
				? body
				: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
						body,
					);
		value = JSON.parse(text);
	} catch {
		return fail("$", "must be valid JSON");
	}
	checkShape(value, 1);
	return value;
};

/** Reads one parsed event, as `readEvent` does. For the receiver. */
export const toEvent = (value: unknown): CloudEvent => {
	if (!isObject(value)) {
		return fail("$", "must be an object");
	}
	// An attribute set to null counts as absent.
	const attributes = new Map(
		Object.entries(value).filter(([, entry]) => entry !== null),
	);
	const text = (name: string): string | undefined => {
		const entry = attributes.get(name);
		return entry === undefined || typeof entry === "string"
			? entry
			: fail(name, "must be a string");
	};
	const required = (name: string): string =>
		text(name) ?? fail(name, "is required");

	if (attributes.get("specversion") !== "1.0") {
		fail("specversion", 'must be "1.0"');
	}
	if (attributes.has("data_base64")) {
		fail("data_base64", "is not supported");
	}
	const data = attributes.get("data");
	if (data !== undefined && !isObject(data)) {
		fail("data", "must be an object");
	}
	const hopcount = attributes.get("hopcount") ?? 0;
	if (typeof hopcount !== "number" || !Number.isInteger(hopcount)) {
		return fail("hopcount", "must be an integer");
	}

	const optional = Object.fromEntries(
		[
			"subject",
			"time",
			"datacontenttype",
			"dataschema",
			"correlationid",
			"causationid",
		].flatMap((name) => {
			const entry = text(name);
			return entry === undefined ? [] : [[name, entry]];
		}),
	);
	const extensions = [...attributes]
		.filter(([name]) => !KNOWN.has(name))
		.map(([name, entry]) =>
			typeof entry === "string" ||
			typeof entry === "boolean" ||
			Number.isInteger(entry)
				? [name, entry]
				: fail("extensions", "must be strings, integers or booleans"),
		);
	const event: CloudEvent = {
		...optional,
		specversion: "1.0",
		id: required("id"),
		source: required("source"),
		type: required("type"),
		hopcount,
		...(data === undefined
			? undefined
			: // SAFETY: checked above to be an object.
				{ data: data as Readonly<Record<string, unknown>> }),
		...(extensions.length > 0
			? { extensions: Object.fromEntries(extensions) }
			: undefined),
	};
	checkEvent(event);

	return event;
};

/**
 * Reads one event. A wrong type or a missing required attribute is refused.
 * `data` is not checked against a schema here.
 *
 * @param body - The JSON as text or as UTF-8 bytes.
 * @throws {InvalidEventError} When it is not a well formed event.
 */
export const readEvent = (body: Uint8Array | string): CloudEvent =>
	toEvent(decodeJson(body));

/**
 * Reads a list of events. All must be well formed.
 *
 * @param body - The JSON as text or as UTF-8 bytes.
 * @param maxEvents - Most events accepted.
 * @throws {InvalidEventError} With the issues of every event, `path` starting with its place.
 */
export const readBatch = (
	body: Uint8Array | string,
	maxEvents: number = DEFAULT_MAX_BATCH,
): CloudEvent[] => toBatch(decodeJson(body), maxEvents);

/** Reads a parsed list of events, as `readBatch` does. For the receiver. */
export const toBatch = (value: unknown, maxEvents: number): CloudEvent[] => {
	if (!Array.isArray(value)) {
		return fail("$", "must be an array");
	}
	if (value.length > maxEvents) {
		return fail("$", "has too many events");
	}
	const events: CloudEvent[] = [];
	const issues: EventIssue[] = [];
	for (const [index, entry] of value.entries()) {
		try {
			events.push(toEvent(entry));
		} catch (error) {
			if (!(error instanceof InvalidEventError)) {
				throw error;
			}
			issues.push(
				...error.issues.map(({ path, rule }) => ({
					path: `${index}.${path}`,
					rule,
				})),
			);
		}
	}
	if (issues.length > 0) {
		throw new InvalidEventError(issues);
	}

	return events;
};

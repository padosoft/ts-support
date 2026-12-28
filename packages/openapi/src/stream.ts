import { checkKeys, type NoUnknownKeys } from "./check-keys";
import { type ComposedSchema, composeSchema } from "./composed-schema";
import type { JsonSchema } from "./json-schema";
import type { AnySchema, SchemaInput, SchemaOutput } from "./schema";
import { shareDefinitions } from "./share-definitions";

export interface StreamConfig {
	/** Schema of the data of every event, by event name. */
	readonly events: Readonly<Record<string, AnySchema>>;
}

/** The live events of an endpoint. Made with {@link defineStream}. */
export interface Stream<Config extends StreamConfig = StreamConfig> {
	readonly "~definedBy": "defineStream";
	readonly def: Config;
}

const LINE_BREAK = /[\r\n]/u;

/**
 * Says that an endpoint answers with Server-Sent Events.
 *
 * @throws {Error} When an event name is empty or has a line break, or there is no event.
 * @example
 * defineStream({ events: { progress: progressSchema, done: resultSchema } })
 */
export const defineStream = <const Config extends StreamConfig>(
	config: Config & NoUnknownKeys<Config, keyof StreamConfig>,
): Stream<Config> => {
	checkKeys(config, { events: true }, "defineStream");
	const names = Object.keys(config.events);

	if (
		names.length === 0 ||
		names.some((name) => name === "" || LINE_BREAK.test(name))
	) {
		throw new Error(
			`Expected at least one event with a name on one line, found ${JSON.stringify(names)}.`,
		);
	}

	return { "~definedBy": "defineStream", def: config };
};

/** One event a handler sends. */
export type StreamEventInput<Events extends StreamConfig["events"]> = {
	[Name in keyof Events & string]: {
		readonly data: SchemaInput<Events[Name]>;
		/**
		 * Unique and not empty. The caller resumes after it with `Last-Event-ID`,
		 * and drops an event it receives twice.
		 */
		readonly id: string;
		readonly type: Name;
	};
}[keyof Events & string];

/**
 * Where a stream stands, with no event: the caller records the id and resumes
 * after it. Yield it first, with the position the following events start from,
 * or a connection lost before the first event leaves the caller without a
 * position, and it misses what happens until it reconnects.
 */
export interface StreamPosition {
	readonly data?: never;
	/** Not empty. Use an id of your own, such as `0`, when nothing has happened yet. */
	readonly id: string;
	readonly type?: never;
}

/** One event as the caller reads it. */
export type StreamEventOutput<Events extends StreamConfig["events"]> = {
	[Name in keyof Events & string]: {
		readonly data: SchemaOutput<Events[Name]>;
		readonly id: string;
		readonly type: Name;
	};
}[keyof Events & string];

/**
 * Where the events of a reply come from. A function receives the position to
 * resume from, and a signal that stops when the caller goes away.
 */
export type EventSourceInput<Event> =
	| AsyncIterable<Event>
	| ((args: {
			readonly lastEventId: string | undefined;
			readonly signal: AbortSignal;
	  }) => AsyncIterable<Event>);

/** The schema of a stream reply, as a type. */
export type StreamSchema<Config extends StreamConfig> = ComposedSchema<
	EventSourceInput<StreamEventInput<Config["events"]> | StreamPosition>,
	AsyncIterable<StreamEventOutput<Config["events"]>>
>;

/** Accepts a source of events. As JSON Schema it is the data of any of the events. */
export const streamSchema = <Config extends StreamConfig>({
	def,
}: Stream<Config>): StreamSchema<Config> =>
	composeSchema(
		(value) =>
			typeof value === "function" ||
			(typeof value === "object" &&
				value !== null &&
				Symbol.asyncIterator in value)
				? {
						// SAFETY: a source of events was checked for; each event is checked as it is sent.
						value: value as AsyncIterable<StreamEventOutput<Config["events"]>>,
					}
				: { issues: [{ message: "Expected a source of events." }] },
		(_direction, convert) => {
			const definitions: JsonSchema = {};
			const anyOf = Object.entries(def.events).map(([name, schema]) =>
				shareDefinitions(name, convert(schema), definitions),
			);

			return Object.keys(definitions).length > 0
				? { $defs: definitions, anyOf }
				: { anyOf };
		},
	);

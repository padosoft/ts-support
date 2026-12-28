import { checkKeys, type KeyList, type NoUnknownKeys } from "./check-keys";
import type { Example } from "./example";
import type { AnySchema, SchemaOutput } from "./schema";

export interface EventConfig {
	/** Schema of `data`. It must describe an object. */
	readonly data: AnySchema;
	/** What happened, in plain words. */
	readonly description: string;
	readonly examples?: readonly Example[];
	/** Who says it, as a URI. `{name}` parts are filled in when an event is made. */
	readonly source: string;
	/** Ids of the endpoints whose data this event changes, such as `stories.list`. */
	readonly touches?: readonly string[];
	/** Reverse DNS name without the version, such as `com.example.note.saved`. */
	readonly type: string;
	/** 1 or more. An optional field keeps it; any other change needs a new one. */
	readonly version: number;
}

/** An event an API can say happened. Made with {@link defineEvent}. */
export interface EventDefinition<Config extends EventConfig = EventConfig> {
	readonly "~definedBy": "defineEvent";
	readonly def: Config;
	/** The type on the wire, with the version at the end. */
	readonly wireType: `${Config["type"]}.v${Config["version"]}`;
}

export interface WebhookConfig {
	/** When a receiver gets it. */
	readonly description: string;
	readonly event: EventDefinition;
}

/** An event sent to other systems over HTTP. Made with {@link defineWebhook}. */
export interface Webhook<Config extends WebhookConfig = WebhookConfig> {
	readonly "~definedBy": "defineWebhook";
	readonly def: Config;
}

/** The type of the `data` of an event, after parsing. */
export type EventData<Event extends EventDefinition> = SchemaOutput<
	Event["def"]["data"]
>;

const EVENT_KEYS: KeyList<EventConfig> = {
	data: true,
	description: true,
	examples: true,
	source: true,
	touches: true,
	type: true,
	version: true,
};

const EVENT_TYPE = /^[a-z][a-z0-9_-]*(?:\.[a-z0-9][a-z0-9_-]*)+$/u;
const VERSION_SUFFIX = /\.v\d+$/u;
const SOURCE =
	/^(?:[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=]|%[0-9A-Fa-f]{2}|\{[A-Za-z][A-Za-z0-9]*\})+$/u;

/**
 * Defines an event. Its type on the wire is `type` with `.v<version>` added.
 *
 * @throws {Error} When the type, the version or the source is not well formed.
 * @example
 * export const noteSaved = defineEvent({
 *   type: "com.example.note.saved",
 *   version: 1,
 *   description: "A note was saved.",
 *   source: "urn:example:notes:{workspace}",
 *   data: z.object({ id: z.string() }),
 * });
 */
export const defineEvent = <const Config extends EventConfig>(
	config: Config & {
		readonly examples?: readonly Example<SchemaOutput<Config["data"]>>[];
	} & NoUnknownKeys<Config, keyof EventConfig>,
): EventDefinition<Config> => {
	checkKeys(config, EVENT_KEYS, `defineEvent "${config.type}"`);
	const { source, type, version } = config;

	if (!EVENT_TYPE.test(type) || VERSION_SUFFIX.test(type)) {
		throw new Error(
			`Expected an event type as lower-case names joined by dots, without the version, found "${type}".`,
		);
	}
	if (!Number.isSafeInteger(version) || version < 1) {
		throw new Error(
			`Event "${type}": expected a version of 1 or more, found ${version}.`,
		);
	}
	if (!SOURCE.test(source)) {
		throw new Error(
			`Event "${type}": expected a URI as source, found "${source}".`,
		);
	}

	return {
		"~definedBy": "defineEvent",
		def: config,
		// SAFETY: the template literal is made of exactly the two values the type names.
		wireType:
			`${type}.v${version}` as `${Config["type"]}.v${Config["version"]}`,
	};
};

/**
 * Defines a webhook: an event this API sends to addresses given by others.
 *
 * @example
 * export const noteSavedHook = defineWebhook({
 *   event: noteSaved,
 *   description: "Sent when a note is saved.",
 * });
 */
export const defineWebhook = <const Config extends WebhookConfig>(
	config: Config & NoUnknownKeys<Config, keyof WebhookConfig>,
): Webhook<Config> => {
	checkKeys(config, { description: true, event: true }, "defineWebhook");

	return { "~definedBy": "defineWebhook", def: config };
};

/**
 * Every event of a list and of a list of webhooks, each once.
 *
 * @throws {Error} When two different definitions have the same type and version.
 */
export const collectEvents = (
	events: readonly EventDefinition[] = [],
	webhooks: readonly Webhook[] = [],
): EventDefinition[] => {
	const found = new Map<string, EventDefinition>();

	for (const event of [...events, ...webhooks.map(({ def }) => def.event)]) {
		const known = found.get(event.wireType);

		if (known && known !== event) {
			throw new Error(
				`Expected one definition of "${event.wireType}", found two.`,
			);
		}
		found.set(event.wireType, event);
	}

	return [...found.values()];
};

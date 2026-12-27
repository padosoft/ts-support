import type {
	EndpointDetails,
	EventSourceInput,
	StreamEventInput,
	StreamPosition,
} from "../internal";
import { validateSchema } from "../internal";

import {
	createEventStream,
	isPosition,
	type ServerEvent,
} from "./event-stream";
import type { Reply } from "./handler";

export interface StreamSettings {
	readonly heartbeatMs: number | undefined;
	readonly onError: (error: unknown) => void;
}

/** Checks each event against its schema as it is sent. */
const checkEvents = (
	endpoint: EndpointDetails,
	source: EventSourceInput<
		StreamEventInput<Record<string, never>> | StreamPosition
	>,
): EventSourceInput<ServerEvent | StreamPosition> =>
	async function* events(args): AsyncIterable<ServerEvent | StreamPosition> {
		const values: AsyncIterable<ServerEvent | StreamPosition> =
			typeof source === "function" ? source(args) : source;
		const schemas = endpoint.stream?.def.events ?? {};

		for await (const event of values) {
			if (isPosition(event)) {
				yield event;
				continue;
			}

			const schema =
				event.type !== undefined && Object.hasOwn(schemas, event.type)
					? schemas[event.type]
					: undefined;

			if (!schema) {
				throw new Error(
					`Expected an event of "${endpoint.id}", found "${event.type}".`,
				);
			}

			const result = await validateSchema(schema, event.data);

			if (result.issues) {
				throw new Error(
					`Event "${event.type}" of "${endpoint.id}" does not match its schema: ${JSON.stringify(result.issues)}`,
				);
			}

			yield { ...event, data: result.value };
		}
	};

/** The answer of a stream endpoint: its events, checked and sent as they come. */
export const streamResponse = (
	endpoint: EndpointDetails,
	reply: Reply,
	request: Request,
	{ heartbeatMs, onError }: StreamSettings,
): Response => {
	const { headers, status } = reply;
	const { body } = createEventStream(
		checkEvents(
			endpoint,
			// SAFETY: the types of `reply` give a stream endpoint a source of its events.
			reply.body as EventSourceInput<
				StreamEventInput<Record<string, never>> | StreamPosition
			>,
		),
		{
			onError,
			request,
			...(heartbeatMs === undefined ? undefined : { heartbeatMs }),
		},
	);
	headers.set("content-type", "text/event-stream");
	headers.set("cache-control", "no-store");

	return new Response(body, { headers, status });
};

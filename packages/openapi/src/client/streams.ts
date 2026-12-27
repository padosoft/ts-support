import type {
	Contract,
	EndpointId,
	ResolveEndpoint,
	Stream,
	StreamEventOutput,
} from "../index";

import { ApiError } from "./api-error";
import type { ContractClient, RequestOptions } from "./client";
import { ConnectionError } from "./connection-error";
import {
	buildRequest,
	type EndpointDescriptor,
	type RequestInput,
} from "./descriptor";
import { EventStreamError, readEventStream } from "./fetch/event-stream";
import { readField } from "./page-position";

/** What iterating a stream endpoint gives: one of its events, or `reset`. */
export type EventItem<Api extends Contract, Id extends EndpointId<Api>> =
	| (ResolveEndpoint<Api, Id>["config"] extends {
			readonly stream: Stream<infer Config>;
	  }
			? StreamEventOutput<Config["events"]>
			: never)
	/** Events were lost. Load the data again: new events are already arriving. */
	| { readonly type: "reset" };

/** Options for reading a stream. */
export interface StreamOptions extends RequestOptions {
	/** Continues from an event an earlier reading saw. */
	readonly lastEventId?: string;
}

/** The facts about a stream endpoint. */
export type StreamDescriptor = EndpointDescriptor & {
	/** Names of the declared events. Others, from a newer server, are skipped. */
	readonly events: readonly string[];
};

const toError = async (
	id: string,
	cause: unknown,
	signal: AbortSignal | undefined,
): Promise<Error> => {
	if (signal?.aborted) {
		return new ConnectionError(id, "aborted", signal.reason);
	}

	if (cause instanceof ApiError || cause instanceof ConnectionError) {
		return cause;
	}

	if (cause instanceof EventStreamError) {
		const body: unknown = await cause.response.json().catch(() => undefined);
		const code = readField(body, "code");
		const status = readField(body, "status");

		if (typeof code === "string" && typeof status === "number") {
			// SAFETY: a problem has a code and a status, which is what was checked.
			return new ApiError(id, body as ApiError["problem"], cause.response);
		}
	}

	return new ConnectionError(id, "unexpectedAnswer", cause);
};

/**
 * Used by generated code, for endpoints with `stream`. Nothing is sent until the
 * result is iterated, and each iteration reads anew.
 */
export const openStream = <Api extends Contract, Id extends EndpointId<Api>>(
	client: ContractClient,
	descriptor: StreamDescriptor & { readonly id: Id },
	input: RequestInput,
	{ headers, lastEventId, signal }: StreamOptions = {},
): AsyncIterable<EventItem<Api, Id>> => {
	const { id } = descriptor;

	const read = async function* events(): AsyncGenerator<
		EventItem<Api, Id>,
		void,
		undefined
	> {
		const { baseUrl, runtime, validator } = client.options;
		let refused: ConnectionError | undefined;

		try {
			// A reconnection sends the request again, which only a `GET` can bear.
			if (descriptor.method !== "GET") {
				throw new Error(`Expected a GET stream, found ${descriptor.method}.`);
			}

			await validator?.request?.(id, input);
			const request = buildRequest(descriptor, input, baseUrl, {
				base: client.options.headers,
				headers,
			});
			const items = readEventStream(request.url, {
				fetch: async (next, init) => {
					// SAFETY: the reader always gives a `Request`.
					const own = new Request(next as Request, {
						...init,
						redirect: "manual",
					});

					try {
						return await client.exchange(descriptor, own);
					} catch (error) {
						if (!(error instanceof ConnectionError)) {
							throw error;
						}

						// The reader would try again after a throw, but not after a 400.
						refused = error;
						return new Response(null, { status: 400 });
					}
				},
				headers: request.headers,
				...(lastEventId === undefined ? undefined : { lastEventId }),
				...(runtime ? { runtime } : undefined),
				...(signal ? { signal } : undefined),
			});

			for await (const item of items) {
				if (item.type === "reset") {
					yield { type: "reset" };
				} else if (descriptor.events.includes(item.event)) {
					let data: unknown = JSON.parse(item.data);

					if (validator?.event) {
						// events are checked in order
						data = await validator.event(id, item.event, data);
					}

					// SAFETY: a declared event, whose data the server checked as it sent it.
					yield { data, id: item.id, type: item.event } as EventItem<Api, Id>;
				}
			}
		} catch (error) {
			throw refused ?? (await toError(id, error, signal));
		}
	};

	return { [Symbol.asyncIterator]: read };
};

import type { Contract } from "../contract";
import {
	collectEvents,
	type EventData,
	type EventDefinition,
	type Webhook,
} from "../event-definition";

type ListedEvent<Api extends Contract> = Api["def"] extends {
	readonly events: infer Events;
}
	? Events extends readonly EventDefinition[]
		? Events[number]
		: never
	: never;

type WebhookEvent<Api extends Contract> = Api["def"] extends {
	readonly webhooks: infer Webhooks;
}
	? Webhooks extends readonly Webhook[]
		? Webhooks[number]["def"]["event"]
		: never
	: never;

/** Every event definition of an API: those in `events` and those of `webhooks`. */
export type ContractEvent<Api extends Contract> =
	ListedEvent<Api> | WebhookEvent<Api>;

/** The type of `data` of one event of an API, by its wire type. */
export type ContractEventData<
	Api extends Contract,
	Type extends ContractEvent<Api>["wireType"],
> = EventData<Extract<ContractEvent<Api>, { readonly wireType: Type }>>;

/**
 * Lists the events of an API, for a receiver or a reader.
 *
 * @example
 * createWebhookReceiver({ events: listContractEvents(api), ...rest });
 */
export const listContractEvents = <Api extends Contract>(
	api: Api,
): ContractEvent<Api>[] =>
	// SAFETY: these are exactly the definitions the two lists of this API hold.
	collectEvents(api.def.events, api.def.webhooks) as ContractEvent<Api>[];

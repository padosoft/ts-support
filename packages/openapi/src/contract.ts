import type { AgentApproval } from "./agent";
import {
	checkKeys,
	type KeyList,
	type NoUnknownKeys,
	requireField,
	requireMade,
} from "./check-keys";
import { checkUnique } from "./check-unique";
import type { Conventions } from "./conventions";
import type { AllowRule } from "./endpoint";
import {
	collectEvents,
	type EventDefinition,
	type Webhook,
} from "./event-definition";
import type { EndpointGroup } from "./group";

export interface ContractConfig {
	/** The 202 answer added to every endpoint that agents may use to write. */
	readonly agentApproval?: AgentApproval;
	/** Findings of `openapi check` that are fine anywhere in the API. */
	readonly allow?: readonly AllowRule[];
	/** Naming and error choices. Without them, codes are camelCase. */
	readonly conventions?: Conventions;
	readonly description: string;
	/** What this API can say happened. */
	readonly events?: readonly EventDefinition[];
	readonly groups: readonly EndpointGroup[];
	/** Meaning of every scope used by the endpoints. */
	readonly scopes?: Readonly<Record<string, string>>;
	readonly title: string;
	readonly version: string;
	/** Events this API sends over HTTP. Their events need no entry in `events`. */
	readonly webhooks?: readonly Webhook[];
}

/** A whole API. Made with {@link defineApi}. */
export interface Contract<Config extends ContractConfig = ContractConfig> {
	readonly "~definedBy": "defineContract";
	readonly def: Config;
}

const CONTRACT_KEYS: KeyList<ContractConfig> = {
	agentApproval: true,
	allow: true,
	conventions: true,
	description: true,
	events: true,
	groups: true,
	scopes: true,
	title: true,
	version: true,
	webhooks: true,
};

/**
 * Defines a whole API from its groups.
 *
 * @throws {Error} When a key is unknown, two events have the same type and
 * version, or two groups or endpoints claim the same id, path or name.
 * @example
 * export const apiContract = defineApi({
 *   title: "Library",
 *   version: "1.0.0",
 *   description: "...",
 *   groups: [bookEndpoints, authorEndpoints],
 * });
 */
export const defineApi = <const Config extends ContractConfig>(
	config: Config & NoUnknownKeys<Config, keyof ContractConfig>,
): Contract<Config> => {
	checkKeys(config, CONTRACT_KEYS, "defineApi");

	for (const rule of config.allow ?? []) {
		checkKeys(rule, { code: true, reason: true }, "`allow` of defineApi");
	}

	requireField(config.groups, "list", "groups", "defineApi");

	for (const group of config.groups) {
		requireMade(group, "defineEndpointGroup", "every group of defineApi");
	}

	collectEvents(config.events, config.webhooks);
	const contract: Contract<Config> = {
		"~definedBy": "defineContract",
		def: config,
	};
	checkUnique(contract);

	return contract;
};

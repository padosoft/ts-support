import {
	checkKeys,
	type KeyList,
	type NoUnknownKeys,
	requireField,
	requireMade,
} from "./check-keys";
import type { AllowRule, Endpoint } from "./endpoint";
import type { ErrorDefinition } from "./error";

export interface EndpointGroupConfig {
	/** Findings of `openapi check` that are fine on every endpoint of the group. */
	readonly allow?: readonly AllowRule[];
	readonly description: string;
	readonly endpoints: Readonly<Record<string, Endpoint>>;
	/** Errors every endpoint of the group can return. */
	readonly errors?: readonly ErrorDefinition[];
	/** Groups inside this one. Their path and id are added to this group's. */
	readonly groups?: readonly EndpointGroup[];
	/** Used in endpoint ids and as the property on the client. */
	readonly id: string;
	/** Path shared by the group, without parameters. */
	readonly path: `/${string}`;
	/** Permissions every endpoint of the group needs. */
	readonly scopes?: readonly string[];
	readonly title: string;
}

/** Related endpoints. Made with {@link defineEndpointGroup}. */
export interface EndpointGroup<
	Config extends EndpointGroupConfig = EndpointGroupConfig,
> {
	readonly "~definedBy": "defineEndpointGroup";
	readonly def: Config;
}

const GROUP_KEYS: KeyList<EndpointGroupConfig> = {
	allow: true,
	description: true,
	endpoints: true,
	errors: true,
	groups: true,
	id: true,
	path: true,
	scopes: true,
	title: true,
};

const GROUP_ID = /^[a-z][A-Za-z0-9]*$/u;

/**
 * Defines a group of endpoints that share a path, errors and scopes.
 * The key of each endpoint becomes its id and its method on the client.
 *
 * @throws {Error} When the id is not camelCase or the path has parameters.
 * @example
 * export const bookEndpoints = defineEndpointGroup({
 *   id: "books",
 *   path: "/books",
 *   title: "Books",
 *   description: "What to read.",
 *   endpoints: { list: listBooks, get: getBook },
 * });
 */
export const defineEndpointGroup = <const Config extends EndpointGroupConfig>(
	config: Config & NoUnknownKeys<Config, keyof EndpointGroupConfig>,
): EndpointGroup<Config> => {
	const where = `defineEndpointGroup "${config.id}"`;
	checkKeys(config, GROUP_KEYS, where);

	for (const rule of config.allow ?? []) {
		checkKeys(rule, { code: true, reason: true }, `\`allow\` of ${where}`);
	}

	requireField(config.id, "text", "id", where);
	requireField(config.path, "text", "path", where);
	requireField(config.endpoints, "object", "endpoints", where);

	for (const [name, endpoint] of Object.entries(config.endpoints)) {
		requireMade(endpoint, "defineEndpoint", `endpoint "${name}" of ${where}`);
	}

	for (const group of config.groups ?? []) {
		requireMade(group, "defineEndpointGroup", `every group in ${where}`);
	}

	for (const error of config.errors ?? []) {
		requireMade(error, "defineError", `every error of ${where}`);
	}

	for (const name of [config.id, ...Object.keys(config.endpoints)]) {
		if (!GROUP_ID.test(name)) {
			throw new Error(
				`Group "${config.id}": expected a camelCase name, found "${name}".`,
			);
		}
	}

	if (config.path.includes("{") || config.path.endsWith("/")) {
		throw new Error(
			`Group "${config.id}": expected a path without parameters or final slash, found "${config.path}".`,
		);
	}

	return { "~definedBy": "defineEndpointGroup", def: config };
};

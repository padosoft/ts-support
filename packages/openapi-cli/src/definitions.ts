import type { Contract, EndpointGroup } from "@padosoft/openapi";

import { isRecord, toList } from "./json";

/** A reason to silence one code, written in the definition. */
export interface AllowEntry {
	readonly code: unknown;
	readonly reason: unknown;
}

/** One `allow` list, with the endpoints it applies to. */
export interface AllowList {
	readonly endpointIds: readonly string[];
	readonly entries: readonly AllowEntry[];
	/** Set when the list is written on an endpoint. */
	readonly endpointId?: string;
}

/** What a definition says that the runtime details of an endpoint do not carry. */
export interface DefinitionExtras {
	readonly allow: readonly AllowList[];
	/** Pointers of the custom rules another server must implement, by endpoint id. */
	readonly serverRules: ReadonlyMap<string, readonly string[]>;
}

/** Definitions written without types may hold anything. */
const readAllow = (rules: unknown): readonly AllowEntry[] =>
	toList(rules).map((entry) =>
		isRecord(entry)
			? { code: entry["code"], reason: entry["reason"] }
			: { code: entry, reason: undefined },
	);

/** Reads `allow` and `serverRules` from the definitions of an API. */
export const readDefinitionExtras = (contract: Contract): DefinitionExtras => {
	const allow: AllowList[] = [];
	const serverRules = new Map<string, readonly string[]>();
	const visit = (
		{ def }: EndpointGroup,
		parents: readonly string[],
	): string[] => {
		const ids = [...parents, def.id];
		const own = Object.entries(def.endpoints).map(([name, endpoint]) => {
			const id = [...ids, name].join(".");
			const entries = readAllow(endpoint.def.allow);
			if (entries.length > 0) {
				allow.push({ endpointId: id, endpointIds: [id], entries });
			}
			const rules = toList(endpoint.def.serverRules).filter(
				(rule) => typeof rule === "string",
			);
			serverRules.set(id, rules);
			return id;
		});
		const all = [
			...own,
			...(def.groups ?? []).flatMap((group) => visit(group, ids)),
		];
		const entries = readAllow(def.allow);
		if (entries.length > 0) {
			allow.push({ endpointIds: all, entries });
		}
		return all;
	};
	const all = contract.def.groups.flatMap((group) => visit(group, []));
	const entries = readAllow(contract.def.allow);
	if (entries.length > 0) {
		// The API's list also covers findings that belong to no endpoint.
		allow.push({ endpointIds: [...all, ""], entries });
	}
	return { allow, serverRules };
};

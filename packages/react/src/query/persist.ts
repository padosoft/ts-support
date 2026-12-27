import type { DehydrateOptions } from "@tanstack/react-query";

export const QUERY_CLIENT_PERSISTENCE_VERSION = 1;

export const shouldPersistQuery: NonNullable<
	DehydrateOptions["shouldDehydrateQuery"]
> = (query) => {
	if (!query.meta?.["persist"]) return false;
	if (query.state.status !== "success") return false;

	const ttl = query.meta["ttl"] as number | undefined;
	if (!ttl) return true;

	const age = Date.now() - query.state.dataUpdatedAt;
	return age < ttl;
};

import { compose } from "./compose";
import { ownRequest } from "./request-state";
import { type ClientRuntime, defaultRuntime } from "./runtime";
import type { Fetch, FetchPolicy } from "./types";

/** What `createFetch` is built from. */
export interface CreateFetchOptions {
	/** The first one is the outermost. */
	readonly policies?: readonly FetchPolicy[];
	/** Defaults to the platform's globals. */
	readonly runtime?: ClientRuntime;
}

/**
 * Builds a `fetch` with policies around it.
 *
 * @example
 * const smartFetch = createFetch({
 *   policies: [timeout({ ms: 30_000 }), auth({ getToken, refresh }), dedupe(), retry()],
 * });
 */
export const createFetch = ({
	policies = [],
	runtime = defaultRuntime,
}: CreateFetchOptions = {}): Fetch => {
	const send = compose(
		policies,
		(request) => {
			// Some platforms refuse their own `fetch` when it is called on an object.
			const { fetch: transport } = runtime;
			return transport(request);
		},
		runtime,
	);

	return async (input, init) => await send(ownRequest(input, init));
};

import { type ClientRuntime, defaultRuntime } from "./fetch/runtime";
import type { Fetch } from "./fetch/types";

/**
 * A runtime for React Native, whose own `fetch` does not stream and which has no
 * random ids. Give a streaming `fetch`, such as Expo's, and a random id source.
 *
 * React Native also lacks `AbortSignal.timeout`, so give the client a `timeout`
 * policy, which replaces it.
 *
 * @example
 * const runtime = createReactNativeRuntime({ fetch, randomId: randomUUID });
 * const api = new ApiClient({ baseUrl, runtime, timeout: timeout({ ms: 30_000 }) });
 */
export const createReactNativeRuntime = ({
	fetch,
	randomId,
}: {
	readonly fetch: Fetch;
	readonly randomId: () => string;
}): ClientRuntime => ({
	fetch,
	now: defaultRuntime.now,
	randomId,
	sleep: defaultRuntime.sleep,
});

/**
 * The policies for the `retry`, `auth`, `dedupe`, `timeout` and `policies`
 * options of `OpenApiClient`, and `createFetch` to use them without a client.
 *
 * The code is that of the pipeline of `@padosoft/openapi`, which the build
 * copies into this package.
 *
 * @example
 * ```ts
 * import { retry, timeout } from "@padosoft/openapi-client/fetch";
 *
 * new MyApiClient({ baseUrl, timeout: timeout({ ms: 30_000 }), retry: retry() });
 * ```
 */
export {
	type AuthOptions,
	auth,
	type ClientRuntime,
	type CreateFetchOptions,
	createFetch,
	dedupe,
	type Fetch,
	type FetchInput,
	type FetchPolicy,
	type RetryOptions,
	retry,
	type Send,
	TimeoutError,
	timeout,
} from "@padosoft/openapi/client/fetch";

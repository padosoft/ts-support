import { compose, type FetchPolicy } from "@padosoft/openapi/client/fetch";
import type { ClientOptions } from "openapi-fetch";
import type { OpenApiClientOptions } from "../types/base";

type Transport = (request: Request, extension?: object) => Promise<Response>;

/** A JavaScript caller may use these names for something else. */
const isPolicy = (value: unknown): value is FetchPolicy =>
	// SAFETY: only `wrap` is read, and `?.` allows for null and undefined.
	typeof (value as Partial<FetchPolicy> | null | undefined)?.wrap ===
	"function";

/**
 * The options to give openapi-fetch. Without a policy option they are the
 * options given. With one, the policies are put around the `fetch`.
 *
 * It uses `compose`, not `createFetch`, so that clients without policies do not
 * carry the whole pipeline.
 */
export function withPolicies(
	options: ClientOptions | undefined,
): ClientOptions | undefined {
	const extended: OpenApiClientOptions | undefined = options;
	const {
		timeout,
		auth,
		dedupe,
		retry,
		policies = [],
		...rest
	} = extended ?? {};
	const all = [timeout, auth, dedupe, retry, ...policies].filter(isPolicy);

	if (!all.length) return options;

	const own: Transport | undefined = rest.fetch;
	// openapi-fetch passes the same second argument with every request.
	let extension: object | undefined;
	const send = compose(all, (request) => {
		// Looked up for each request, so the global can be replaced later.
		// SAFETY: a `fetch` may ignore the second argument that openapi-fetch gives.
		const transport: Transport = own ?? (globalThis.fetch as Transport);
		return extension ? transport(request, extension) : transport(request);
	});

	return {
		...rest,
		// A request of its own, so that policies may change its headers.
		fetch: async (request: Request, given?: object) => {
			extension = given;
			return await send(new Request(request));
		},
	};
}

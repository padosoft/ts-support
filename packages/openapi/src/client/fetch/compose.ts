import { keepWith } from "./request-state";
import type { ClientRuntime } from "./runtime";
import type { FetchPolicy, Send } from "./types";

/**
 * Puts the policies around what sends the request, the first one outermost.
 * Policies keep state, so compose once for each client.
 *
 * `createFetch` is this with a `Request` of its own and the platform's `fetch`.
 * Use it when you already have a `Request` and something that sends it. The
 * policies may change the headers of the request, so give each call its own.
 *
 * @param runtime Given to the policies. Without it each uses the platform's.
 *
 * @example
 * const send = compose([retry()], (request) => fetch(request));
 * await send(new Request("https://notes.example/notes"));
 */
export const compose = (
	policies: readonly FetchPolicy[],
	transport: Send,
	runtime?: ClientRuntime,
): Send =>
	policies.reduceRight<Send>(
		(next, policy) => policy.wrap(next, runtime),
		async (request) => {
			const response = await transport(request);

			if (response.body) {
				// An abort must reach the body for as long as it can be read.
				keepWith(response.body, request);
			}

			return response;
		},
	);

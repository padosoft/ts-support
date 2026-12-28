import type { ApiError } from "./api-error";
import type { ConnectionError } from "./connection-error";
import type { EndpointDescriptor } from "./descriptor";

type Awaitable<Value> = Promise<Value> | Value;

/** A named set of hooks. Every hook is optional. */
export interface ClientMiddleware {
	/** Shown in errors and used to remove the middleware. */
	readonly name: string;
	/** The request failed, for any reason. An error thrown here is ignored, so the caller always gets the original failure. */
	readonly onError?: (args: {
		readonly endpoint: EndpointDescriptor;
		readonly error: ApiError | ConnectionError;
	}) => Awaitable<void>;
	/** Before sending. Return a request to replace it. */
	readonly onRequest?: (args: {
		readonly endpoint: EndpointDescriptor;
		readonly request: Request;
	}) => Awaitable<Request | undefined>;
	/** After any answer, before reading it. Return a response to replace it. */
	readonly onResponse?: (args: {
		readonly endpoint: EndpointDescriptor;
		readonly request: Request;
		readonly response: Response;
	}) => Awaitable<Response | undefined>;
}

/**
 * Defines a middleware.
 *
 * @example
 * client.use(defineClientMiddleware({
 *   name: "auth",
 *   onRequest: ({ request }) => { request.headers.set("authorization", `Bearer ${token()}`); },
 * }));
 */
export const defineClientMiddleware = (
	middleware: ClientMiddleware,
): ClientMiddleware => middleware;

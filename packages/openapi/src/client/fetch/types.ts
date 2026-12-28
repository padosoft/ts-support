import type { ClientRuntime } from "./runtime";

/** Anything `fetch` accepts as its first argument. */
export type FetchInput = Request | string | URL;

/** A function that can be used wherever `fetch` is expected. */
export type Fetch = (
	input: FetchInput,
	init?: RequestInit,
) => Promise<Response>;

/** One step of the pipeline. It always gets a `Request` that the pipeline owns. */
export type Send = (request: Request) => Promise<Response>;

/** Behaviour that wraps a request, such as a time limit or retries. */
export interface FetchPolicy {
	/** Says which policy this is. */
	readonly name: string;
	/**
	 * Returns a step that does its work around `next`. `createFetch` always gives
	 * a runtime. A client gives the one in its options, if there is one.
	 */
	readonly wrap: (next: Send, runtime?: ClientRuntime) => Send;
}

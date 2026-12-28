import type { FetchInput } from "./types";

/** What the pipeline knows about a request and `Request` cannot say. */
export interface RequestState {
	/** When the whole call must have answered, in the runtime's milliseconds. */
	deadline: number | undefined;
	/** The caller gave a stream as the body, so it can be sent only once. */
	readonly oneShot: boolean;
}

const states = /* @__PURE__ */ new WeakMap<Request, RequestState>();

const chains = /* @__PURE__ */ new WeakMap<object, readonly object[]>();

/**
 * Keeps `holds` in memory for as long as `owner` is. In some runtimes a request
 * follows the signal it was made from only weakly: once that one is collected,
 * an abort no longer reaches the body.
 */
export const keepWith = (owner: object, ...holds: readonly object[]): void => {
	chains.set(owner, holds);
};

/** What is known about a request. */
export const stateOf = (request: Request): RequestState =>
	states.get(request) ?? { deadline: undefined, oneShot: false };

/** Records what is known about a request. */
export const remember = (request: Request, state: RequestState): Request => {
	states.set(request, state);
	return request;
};

const isStream = (body: unknown): boolean =>
	typeof body === "object" &&
	body !== null &&
	(Symbol.asyncIterator in body ||
		(typeof ReadableStream === "function" && body instanceof ReadableStream));

// `Request` declares one signature for each kind of input.
const toRequest = (input: FetchInput, init?: RequestInit): Request => {
	if (typeof input === "string") {
		return new Request(input, init);
	}

	return input instanceof URL
		? new Request(input.href, init)
		: new Request(input, init);
};

/** Makes the request the pipeline owns, so policies may change its headers. */
export const ownRequest = (input: FetchInput, init?: RequestInit): Request =>
	remember(toRequest(input, init), {
		deadline: undefined,
		oneShot: isStream(init?.body),
	});

/** A copy that can be sent separately, with the same knowledge attached. */
export const cloneRequest = (request: Request): Request => {
	const copy = remember(request.clone(), stateOf(request));
	keepWith(copy, request);
	return copy;
};

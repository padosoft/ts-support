import type {
	Contract,
	EndpointId,
	EndpointInfo,
	EndpointProblem,
	Problem,
} from "../index";

import { ApiError } from "./api-error";
import type { SafeResult } from "./call";
import { ApiCall } from "./call";
import { ConnectionError } from "./connection-error";
import type { BodyKind, EndpointDescriptor, RequestInput } from "./descriptor";
import { buildRequest } from "./descriptor";
import { discard } from "./fetch/abort";
import { compose } from "./fetch/compose";
import { randomId } from "./fetch/random-id";
import { retryAfterMs } from "./fetch/retry-after";
import type { ClientRuntime } from "./fetch/runtime";
import type { Fetch, FetchPolicy, Send } from "./fetch/types";
import type { ClientMiddleware } from "./middleware";

/** Checks values against the contract. See `@padosoft/openapi/client/validation`. */
export interface ClientValidator {
	/** @throws {Error} When the input does not match. */
	readonly request?: (endpointId: string, input: RequestInput) => Promise<void>;
	/** @throws {Error} When the body does not match. */
	readonly response?: (
		endpointId: string,
		status: number,
		body: unknown,
	) => Promise<unknown>;
	/** @throws {Error} When the data of a stream event does not match. */
	readonly event?: (
		endpointId: string,
		name: string,
		data: unknown,
	) => Promise<unknown>;
}

/**
 * How a client is set up. Without `auth`, `retry`, `timeout`, `dedupe` and
 * `policies` it retries `GET` twice and gives each attempt 30 seconds.
 */
export interface ClientOptions {
	/** From `auth()` of `@padosoft/openapi/client/fetch`. */
	readonly auth?: FetchPolicy;
	/** Address of the API, including its version: `http://127.0.0.1:4780/api/v1`. */
	readonly baseUrl: string;
	/** Replaces the global `fetch`, for tests and in-process calls. */
	readonly fetch?: (request: Request) => Promise<Response>;
	/** From `dedupe()`. Identical `GET`s in flight share one request. */
	readonly dedupe?: FetchPolicy;
	readonly headers?: Readonly<Record<string, string>>;
	/** More policies, inside the four above: they see every attempt. */
	readonly policies?: readonly FetchPolicy[];
	/**
	 * Extra attempts for `GET` requests that fail before an answer. Defaults to 2,
	 * or to 0 when there is a `retry` policy.
	 */
	readonly retries?: number;
	/** From `retry()`. */
	readonly retry?: FetchPolicy;
	/** What the platform offers, such as the one of React Native. */
	readonly runtime?: ClientRuntime;
	/** From `timeout()`. */
	readonly timeout?: FetchPolicy;
	/**
	 * Time for each attempt, body included. Defaults to 30 seconds, or to none
	 * when there is a `timeout` policy.
	 */
	readonly timeoutMs?: number;
	/** Leave out to trust the server and keep schemas out of the bundle. */
	readonly validator?: ClientValidator;
}

export interface RequestOptions {
	readonly headers?: Readonly<Record<string, string>>;
	readonly signal?: AbortSignal;
	readonly timeoutMs?: number;
}

/** What a call to an endpoint with `concurrency` needs: the `ETag` that was read. */
export type IfMatchOptions = RequestOptions &
	(
		| { readonly ifMatch: string }
		| { readonly headers: { readonly "if-match": string } }
	);

/** What a call to an endpoint with `idempotency` can set. */
export interface IdempotencyOptions extends RequestOptions {
	/** Defaults to a new one for each call. */
	readonly idempotencyKey?: string;
}

/** Every option a call understands. */
export interface CallOptions extends IdempotencyOptions {
	/** Replaces the client's, to follow an address the server gave. */
	readonly baseUrl?: string;
	readonly ifMatch?: string;
}

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_RETRIES = 2;
const RETRY_DELAY_MS = 200;
const MAX_RETRY_AFTER_MS = 10_000;
/** A browser gives status 0 for a redirect that it was told not to follow. */
const REDIRECTS = new Set([0, 301, 302, 303, 307, 308]);
const RETRY_STATUSES: ReadonlySet<number> = new Set([502, 503, 504]);

const readBody = async (
	response: Response,
	kind: BodyKind,
): Promise<unknown> => {
	if (kind === "json") {
		return await response.json();
	}

	return kind === "binary" ? await response.blob() : undefined;
};

/** Waits, or returns as soon as the signal aborts. */
const wait = async (
	milliseconds: number,
	signal: AbortSignal | undefined,
): Promise<void> => {
	if (signal?.aborted) {
		return;
	}

	await new Promise<void>((resolve) => {
		const finish = () => {
			clearTimeout(timer);
			signal?.removeEventListener("abort", finish);
			resolve();
		};
		const timer = setTimeout(finish, milliseconds);
		signal?.addEventListener("abort", finish);
	});
};

/** An answer whose body is still to be read, so it can still fail. */
interface PendingAnswer {
	readonly response: Response;
	/** Finds why reading failed: the timeout and the caller's signal cover the body too. */
	readonly toError: (
		cause: unknown,
		otherwise: ConnectionError["reason"],
	) => ConnectionError;
}

const isProblem = (value: unknown): value is Problem =>
	typeof value === "object" &&
	value !== null &&
	"code" in value &&
	"status" in value;

/** Sends requests for a generated client. Generated classes share one instance. */
export class ContractClient {
	readonly #middlewares: ClientMiddleware[] = [];
	readonly options: ClientOptions;
	readonly #send: Send;
	readonly #retries: number;
	readonly #timeoutMs: number | undefined;
	/** Set when a policy limits the time, so its failure is told apart. */
	readonly #timed: boolean;

	constructor(options: ClientOptions) {
		this.options = options;
		const { auth, dedupe, policies = [], retry, runtime, timeout } = options;
		const all = [timeout, auth, dedupe, retry, ...policies].filter(
			(policy) => policy !== undefined,
		);
		const has = (name: string): boolean =>
			all.some((policy) => policy.name === name);

		this.#timed = has("timeout");
		this.#retries = options.retries ?? (has("retry") ? 0 : DEFAULT_RETRIES);
		this.#timeoutMs =
			options.timeoutMs ?? (this.#timed ? undefined : DEFAULT_TIMEOUT_MS);
		this.#send = compose(
			all,
			async (request) => {
				// Looked up for each request, so it can be replaced later.
				// SAFETY: a `fetch` may ignore the second argument.
				const send = (options.fetch ?? runtime?.fetch ?? fetch) as Fetch;
				// Given again only where the request does not say it, as in React
				// Native: a second argument undoes its `referrerPolicy`.
				return await send(
					request,
					request.redirect === "manual" ? undefined : { redirect: "manual" },
				);
			},
			runtime,
		);
	}

	/**
	 * Adds a middleware. They run in the order they were added.
	 *
	 * @returns A function that removes it.
	 * @throws {Error} When the name is already in use.
	 */
	use(middleware: ClientMiddleware): () => void {
		if (this.#middlewares.some(({ name }) => name === middleware.name)) {
			throw new Error(
				`Expected a new middleware name, found "${middleware.name}" twice.`,
			);
		}

		this.#middlewares.push(middleware);

		return () => this.eject(middleware.name);
	}

	/** Removes a middleware by name. */
	eject(name: string): void {
		const index = this.#middlewares.findIndex(
			(middleware) => middleware.name === name,
		);

		if (index !== -1) {
			this.#middlewares.splice(index, 1);
		}
	}

	/** Used by generated code. */
	call<Api extends Contract, Id extends EndpointId<Api>>(
		descriptor: EndpointDescriptor & { readonly id: Id },
		input: RequestInput,
		options: CallOptions = {},
	): ApiCall<EndpointInfo<Api, Id>["response"], EndpointProblem<Api, Id>> {
		return new ApiCall(this.run(descriptor, input, options));
	}

	/** One call, as a result that never throws. Used by the other client features. */
	async run<Responses, Body extends Problem>(
		descriptor: EndpointDescriptor,
		input: RequestInput,
		options: CallOptions = {},
	): Promise<SafeResult<Responses, Body>> {
		try {
			const { data, response } = await this.#perform(
				descriptor,
				input,
				options,
			);

			// SAFETY: the server validates every answer against the contract these types come from.
			return {
				data,
				ok: true,
				response,
				status: response.status,
			} as unknown as SafeResult<Responses, Body>;
		} catch (error) {
			const failure =
				error instanceof ApiError || error instanceof ConnectionError
					? error
					: new ConnectionError(descriptor.id, "unexpectedAnswer", error);

			for (const middleware of this.#middlewares) {
				try {
					// hooks run in order
					await middleware.onError?.({ endpoint: descriptor, error: failure });
				} catch {
					// The original failure matters more, and `safe()` promises not to throw.
				}
			}

			// SAFETY: an ApiError holds a problem declared by this endpoint or a built-in one.
			return { error: failure, ok: false } as SafeResult<Responses, Body>;
		}
	}

	/**
	 * Sends one request through the middleware and the policies.
	 *
	 * @param toError - What to throw when no answer arrives.
	 */
	async exchange(
		endpoint: EndpointDescriptor,
		original: Request,
		toError: (cause: unknown) => unknown = (cause) => cause,
	): Promise<Response> {
		let request = original;

		for (const middleware of this.#middlewares) {
			// hooks run in order
			request =
				(await middleware.onRequest?.({ endpoint, request })) ?? request;
		}

		let response: Response;

		try {
			response = await this.#send(request);
		} catch (error) {
			throw toError(error);
		}

		// A followed redirect takes the body and own headers to another server.
		if (response.redirected || REDIRECTS.has(response.status)) {
			discard(response);
			throw new ConnectionError(
				endpoint.id,
				"unexpectedAnswer",
				// The answer is the cause: its status and `Location` say what happened.
				response,
			);
		}

		for (const middleware of this.#middlewares) {
			response =
				// hooks run in order
				(await middleware.onResponse?.({ endpoint, request, response })) ??
				response;
		}

		return response;
	}

	async #perform(
		descriptor: EndpointDescriptor,
		input: RequestInput,
		options: RequestOptions,
	): Promise<{ data: unknown; response: Response }> {
		await this.options.validator?.request?.(descriptor.id, input);
		const attempts = descriptor.method === "GET" ? this.#retries + 1 : 1;
		// Made once, so every attempt of this call carries the same one.
		const key = descriptor.idempotency
			? (this.options.runtime?.randomId ?? randomId)()
			: undefined;
		const { response, toError } = await this.#fetchWithRetries(
			descriptor,
			input,
			options,
			attempts,
			key,
		);
		const kind = descriptor.responses[response.status];
		let body: unknown;

		try {
			body = await readBody(response, kind ?? "json");
		} catch (error) {
			const failure = toError(error, "unexpectedAnswer");

			// An error page that is not JSON is reported below, with its status.
			if (kind || failure.reason !== "unexpectedAnswer") {
				throw failure;
			}
		}

		if (!kind) {
			throw isProblem(body)
				? new ApiError(descriptor.id, body, response)
				: new ConnectionError(
						descriptor.id,
						"unexpectedAnswer",
						`Status ${response.status}`,
					);
		}

		const validate =
			kind === "json" ? this.options.validator?.response : undefined;

		return {
			data: validate
				? await validate(descriptor.id, response.status, body)
				: body,
			response,
		};
	}

	async #fetchWithRetries(
		descriptor: EndpointDescriptor,
		input: RequestInput,
		options: RequestOptions,
		attempts: number,
		key: string | undefined,
	): Promise<PendingAnswer> {
		for (let attempt = 1; ; attempt += 1) {
			const isLast = attempt >= attempts;
			let asked = 0;

			if (options.signal?.aborted) {
				throw new ConnectionError(
					descriptor.id,
					"aborted",
					options.signal.reason,
				);
			}

			try {
				// attempts follow each other
				const answer = await this.#fetchOnce(descriptor, input, options, key);

				const { response } = answer;

				if (isLast || !RETRY_STATUSES.has(response.status)) {
					return answer;
				}

				asked = retryAfterMs(response, Date.now()) ?? 0;

				// Asked to stay away longer than a call should wait: this is the answer.
				if (asked > MAX_RETRY_AFTER_MS) {
					return answer;
				}

				discard(response);
			} catch (error) {
				const canRetry =
					error instanceof ConnectionError && error.reason === "network";

				if (isLast || !canRetry) {
					throw error;
				}
			}

			// waits before the next attempt
			await wait(Math.max(RETRY_DELAY_MS * attempt, asked), options.signal);
		}
	}

	async #fetchOnce(
		descriptor: EndpointDescriptor,
		input: RequestInput,
		options: CallOptions,
		key: string | undefined,
	): Promise<PendingAnswer> {
		const ms = options.timeoutMs ?? this.#timeoutMs;
		const timeout = ms === undefined ? undefined : AbortSignal.timeout(ms);
		const signal =
			timeout && options.signal
				? AbortSignal.any([options.signal, timeout])
				: (timeout ?? options.signal);

		const toError: PendingAnswer["toError"] = (cause, otherwise) => {
			const stopped = options.signal?.aborted ? "aborted" : otherwise;
			const expired =
				timeout?.aborted ||
				// SAFETY: only the name is read, and anything may lack it.
				(this.#timed && (cause as Error | undefined)?.name === "TimeoutError");

			return new ConnectionError(
				descriptor.id,
				expired ? "timeout" : stopped,
				cause,
			);
		};

		const request = buildRequest(
			descriptor,
			input,
			options.baseUrl ?? this.options.baseUrl,
			{
				base: this.options.headers,
				headers: options.headers,
				...(signal ? { signal } : undefined),
			},
		);

		if (options.ifMatch !== undefined) {
			request.headers.set("if-match", options.ifMatch);
		}

		// The option wins over a header, and a header wins over a made key.
		const idempotencyKey =
			options.idempotencyKey ??
			(request.headers.has("idempotency-key") ? undefined : key);

		if (idempotencyKey !== undefined) {
			// A structured header string, as the draft asks: quotes and `\` escaped.
			request.headers.set("idempotency-key", JSON.stringify(idempotencyKey));
		}

		const response = await this.exchange(descriptor, request, (cause) =>
			toError(cause, "network"),
		);

		return { response, toError };
	}
}

import type {
	AnySchema,
	ApprovalFollow,
	Contract,
	EndpointId,
	EndpointInfo,
	EndpointProblem,
	Operation,
	OperationBody,
	OperationProgress,
	Problem,
	ResolveEndpoint,
	SchemaOutput,
} from "../index";

import { ApiError } from "./api-error";
import { ApiCall, type SafeResult } from "./call";
import type { CallOptions, ContractClient } from "./client";
import { ConnectionError } from "./connection-error";
import type { EndpointDescriptor, RequestInput } from "./descriptor";
import { abortReason, untilAbort } from "./fetch/abort";
import { retryAfterMs } from "./fetch/retry-after";
import { defaultRuntime } from "./fetch/runtime";
import { readField } from "./page-position";

export type { ApprovalFollow } from "../index";

type ConfigOf<
	Api extends Contract,
	Id extends EndpointId<Api>,
> = ResolveEndpoint<Api, Id>["config"] extends {
	readonly operation: Operation<infer Config>;
}
	? Config
	: never;

/** What a finished operation of an endpoint holds. */
export type OperationResult<
	Api extends Contract,
	Id extends EndpointId<Api>,
> = SchemaOutput<ConfigOf<Api, Id>["result"]>;

/** The `progress` of an operation of an endpoint. */
export type ProgressOf<Api extends Contract, Id extends EndpointId<Api>> =
	ConfigOf<Api, Id> extends {
		readonly progress: infer Schema extends AnySchema;
	}
		? SchemaOutput<Schema>
		: OperationProgress;

/** The proposal the API declares with `agentApproval`. */
export type ProposalOf<
	Api extends Contract,
	Id extends EndpointId<Api>,
> = ResolveEndpoint<Api, Id>["approval"] extends AnySchema
	? SchemaOutput<ResolveEndpoint<Api, Id>["approval"]>
	: unknown;

/** How to follow long work. */
export interface WaitOptions<Result = unknown, Progress = unknown> {
	/** Called with the first state seen, and then when status or progress change. */
	readonly onProgress?: (operation: OperationBody<Result, Progress>) => void;
	/** Stops the waiting. It does not cancel the work. */
	readonly signal?: AbortSignal;
}

/** The operation ended in failure. `is()` and `problem` work as on any error. */
export class OperationFailedError<
	Body extends Problem = Problem,
> extends ApiError<Body> {
	readonly operation: OperationBody;

	constructor(endpointId: string, problem: Body, operation: OperationBody) {
		super(endpointId, problem);
		this.operation = operation;
	}
}

/** Somebody cancelled the operation. */
export class OperationCancelledError extends Error {
	override readonly name = "OperationCancelledError";
	readonly endpointId: string;
	readonly operation: OperationBody;

	constructor(endpointId: string, operation: OperationBody) {
		super(`Operation "${operation.id}" was cancelled.`);
		this.endpointId = endpointId;
		this.operation = operation;
	}
}

/** A person must approve the action first. `.waitForApproval()` waits for that. */
export class ApprovalRequiredError<Proposal = unknown> extends Error {
	override readonly name = "ApprovalRequiredError";
	readonly endpointId: string;
	/** Where the proposal can be read, when the server said. */
	readonly location: string | undefined;
	readonly proposal: Proposal;

	constructor(
		endpointId: string,
		proposal: Proposal,
		location: string | undefined,
	) {
		super(`Request "${endpointId}" waits for a person's approval.`);
		this.endpointId = endpointId;
		this.proposal = proposal;
		this.location = location;
	}
}

/** The person said no, or the proposal ran out. */
export class ApprovalRejectedError<Proposal = unknown> extends Error {
	override readonly name = "ApprovalRejectedError";
	readonly endpointId: string;
	readonly proposal: Proposal;

	constructor(endpointId: string, proposal: Proposal) {
		super(`The approval of "${endpointId}" was refused.`);
		this.endpointId = endpointId;
		this.proposal = proposal;
	}
}

type Answer = SafeResult<Record<number, { readonly body: unknown }>, Problem>;

/** Failures of one read that say nothing about the work. */
const PASSING = [408, 429, 502, 503, 504];
const MAX_FAILURES = 5;
const DEFAULT_POLL_MS = 2000;
/** Keeps a server that asks for no wait from being asked without pause. */
const MIN_POLL_MS = 1000;

const isOperation = (value: unknown): value is OperationBody =>
	readField(value, "object") === "operation" &&
	typeof readField(value, "status") === "string";

const here = (): string | undefined => {
	const href = readField(Reflect.get(globalThis, "location"), "href");
	return typeof href === "string" ? href : undefined;
};

/** Everything needed to read what a first answer points to. */
class Follower {
	readonly #client: ContractClient;
	readonly #descriptor: EndpointDescriptor;
	readonly #options: CallOptions;
	readonly #signal: AbortSignal | undefined;
	/** The last wait the server asked for. */
	delayMs = DEFAULT_POLL_MS;

	constructor(
		client: ContractClient,
		descriptor: EndpointDescriptor,
		options: CallOptions,
		signal: AbortSignal | undefined,
	) {
		this.#client = client;
		this.#descriptor = descriptor;
		this.#options = options;
		this.#signal = signal;
	}

	get id(): string {
		return this.#descriptor.id;
	}

	unexpected(why: string): ConnectionError {
		return new ConnectionError(this.id, "unexpectedAnswer", why);
	}

	stopped(): ConnectionError {
		return new ConnectionError(
			this.id,
			"aborted",
			this.#signal && abortReason(this.#signal),
		);
	}

	/** Waits for work, unless the caller stops waiting first. */
	async unlessAborted<Value>(work: Promise<Value>): Promise<Value> {
		if (!this.#signal) {
			return await work;
		}

		try {
			return await untilAbort(work, this.#signal);
		} catch (error) {
			throw this.#signal.aborted ? this.stopped() : error;
		}
	}

	read(response: Response): void {
		const runtime = this.#client.options.runtime ?? defaultRuntime;
		const asked = retryAfterMs(response, runtime.now());

		if (asked !== undefined) {
			this.delayMs = Math.max(MIN_POLL_MS, asked);
		}
	}

	async pause(ms: number = this.delayMs): Promise<void> {
		const runtime = this.#client.options.runtime ?? defaultRuntime;

		try {
			await runtime.sleep(ms, this.#signal);
		} catch (error) {
			throw this.#signal?.aborted ? this.stopped() : error;
		}

		if (this.#signal?.aborted) {
			throw this.stopped();
		}
	}

	/**
	 * An address the server gave, resolved against the request. It must be on the
	 * API's own origin, because the credentials go with the request.
	 */
	resolve(address: string, from: string): string {
		const base = new URL(this.#client.options.baseUrl, here());
		const url = new URL(
			address,
			new URL(from, `${base.href.replace(/\/$/u, "")}/`),
		);

		if (url.origin !== base.origin) {
			throw this.unexpected(`Refused to follow "${url.href}" off the API.`);
		}

		return url.href;
	}

	/** Reads an address, again after a passing failure. */
	async get(url: string): Promise<{ data: unknown; response: Response }> {
		const {
			idempotencyKey: _key,
			ifMatch: _match,
			headers: own = {},
			...options
		} = this.#options;
		// A read takes neither, however the caller wrote the name.
		const headers = Object.fromEntries(
			Object.entries(own).filter(
				([name]) => !/^(?:idempotency-key|if-match)$/iu.test(name),
			),
		);

		for (let failures = 1; ; failures += 1) {
			// tries follow each other
			const result = await this.unlessAborted(
				this.#client.run<Record<number, { readonly body: unknown }>, Problem>(
					{
						body: "empty",
						id: `${this.id}#operation`,
						method: "GET",
						path: "",
						responses: { 200: "json", 202: "json" },
					},
					{},
					{
						...options,
						baseUrl: url,
						headers,
						...(this.#signal ? { signal: this.#signal } : undefined),
					},
				),
			);

			if (result.ok) {
				this.read(result.response);
				return { data: result.data, response: result.response };
			}

			const { error } = result;
			const passing =
				error instanceof ApiError
					? PASSING.includes(error.status)
					: error.reason === "network" || error.reason === "timeout";

			if (!passing || failures >= MAX_FAILURES) {
				throw this.#signal?.aborted ? this.stopped() : error;
			}

			// The server's own wait, in whole seconds, for this try only.
			const asked =
				error instanceof ApiError && error.retryAfter
					? Math.ceil((error.retryAfter.getTime() - Date.now()) / 1000) * 1000
					: undefined;

			// waits before the next try
			await this.pause(
				asked === undefined ? undefined : Math.max(MIN_POLL_MS, asked),
			);
		}
	}

	/** Polls until the operation ends, and gives its result. */
	async finish(
		first: unknown,
		url: string,
		onProgress: WaitOptions["onProgress"],
	): Promise<unknown> {
		let data = first;
		let seen: string | undefined;

		for (;;) {
			if (!isOperation(data)) {
				throw this.unexpected("Expected an operation.");
			}

			const state = JSON.stringify([data.status, data.progress]);

			if (state !== seen) {
				seen = state;
				onProgress?.(data);
			}

			if (data.status === "succeeded") {
				return data.result;
			}

			if (data.status === "cancelled") {
				throw new OperationCancelledError(this.id, data);
			}

			if (data.status === "failed") {
				throw new OperationFailedError(
					this.id,
					data.error ?? {
						code: "unknown",
						detail: `Operation "${data.id}" failed without saying why.`,
						resolution: "",
						status: 500,
						title: "Operation failed",
						type: "urn:problem:unknown",
					},
					data,
				);
			}

			// waits before reading again
			await this.pause();
			data = await this.check((await this.get(url)).data);
		}
	}

	/** Validates an operation read later, when the client validates answers. */
	async check(data: unknown): Promise<unknown> {
		const validate = this.#client.options.validator?.response;

		try {
			return validate ? await validate(this.id, 202, data) : data;
		} catch (error) {
			throw new ConnectionError(this.id, "unexpectedAnswer", error);
		}
	}
}

interface Accepted {
	readonly client: ContractClient;
	readonly descriptor: EndpointDescriptor;
	readonly first: Promise<Answer>;
	readonly options: CallOptions;
}

/** Reads the first answer of the call, and where it points. */
const start = async (
	{ client, descriptor, first, options }: Accepted,
	signal: AbortSignal | undefined,
): Promise<{
	data: unknown;
	follower: Follower;
	from: string;
	location: string | undefined;
}> => {
	const follower = new Follower(
		client,
		descriptor,
		options,
		signal ?? options.signal,
	);
	const result = await follower.unlessAborted(first);

	if (!result.ok) {
		throw result.error;
	}

	follower.read(result.response);
	const base = client.options.baseUrl.replace(/\/$/u, "");

	return {
		data: result.data,
		follower,
		// An answer made in the same process has no address of its own.
		from: result.response.url || `${base}${descriptor.path}`,
		location: result.response.headers.get("location") ?? undefined,
	};
};

const followOperation = async (
	follower: Follower,
	data: unknown,
	location: string | undefined,
	from: string,
	onProgress: WaitOptions["onProgress"],
): Promise<unknown> => {
	if (!location) {
		throw follower.unexpected("Expected a Location header.");
	}

	const url = follower.resolve(location, from);

	return await follower.finish(data, url, onProgress);
};

/** A call to an endpoint that starts long work. */
export class OperationCall<
	Responses,
	Body extends Problem,
	Result,
	Progress,
	Proposal = unknown,
> extends ApiCall<Responses, Body> {
	/**
	 * Waits until the work ends and gives its result.
	 *
	 * @throws {OperationFailedError} When the work failed.
	 * @throws {OperationCancelledError} When it was cancelled.
	 * @throws {ApprovalRequiredError} When a person must approve it first.
	 * @throws {ConnectionError} With reason `aborted` when the signal aborts.
	 */
	readonly wait: (options?: WaitOptions<Result, Progress>) => Promise<Result>;

	constructor(
		accepted: Omit<Accepted, "first"> & {
			readonly first: Promise<SafeResult<Responses, Body>>;
		},
	) {
		super(accepted.first);
		// SAFETY: only the status, data and response are read, which every result has.
		const call = accepted as unknown as Accepted;

		this.wait = async ({ onProgress, signal } = {}) => {
			const { data, follower, from, location } = await start(call, signal);

			if (readField(data, "object") === "proposal") {
				// SAFETY: the server checked a proposal against its declared schema.
				throw new ApprovalRequiredError(
					follower.id,
					data as Proposal,
					location,
				);
			}

			// SAFETY: the callback gets the operation this endpoint declares.
			const report = onProgress as WaitOptions["onProgress"];

			// SAFETY: the result has the type the operation declares.
			return (await followOperation(
				follower,
				data,
				location,
				from,
				report,
			)) as Result;
		};
	}
}

/** A call to long work that may first wait for a person. */
export class ApprovableOperationCall<
	Responses,
	Body extends Problem,
	Result,
	Progress,
	Proposal,
> extends OperationCall<Responses, Body, Result, Progress, Proposal> {
	/**
	 * Waits for the person's decision, then for the work. Without a proposal it is
	 * the same as `wait`.
	 *
	 * @throws {ApprovalRejectedError} When the answer is no.
	 */
	readonly waitForApproval: (
		options?: WaitOptions<Result, Progress>,
	) => Promise<Result>;

	constructor(
		accepted: ConstructorParameters<
			typeof OperationCall<Responses, Body, Result, Progress, Proposal>
		>[0],
		follow: ApprovalFollow,
	) {
		super(accepted);
		// SAFETY: only the status, data and response are read, which every result has.
		const call = accepted as unknown as Accepted;

		this.waitForApproval = async (options = {}) => {
			const { data, follower, from, location } = await start(
				call,
				options.signal,
			);

			if (readField(data, "object") !== "proposal") {
				return await this.wait(options);
			}

			if (!location) {
				throw new ApprovalRequiredError(follower.id, data, location);
			}

			const url = follower.resolve(location, from);

			for (;;) {
				// reads follow each other
				const { data: proposal } = await follower.get(url);
				const status = readField(proposal, follow.status);

				if (status === follow.approved) {
					const address = readField(proposal, follow.operation);

					if (typeof address !== "string") {
						throw follower.unexpected(
							`Expected an approved proposal to name its operation in "${follow.operation}".`,
						);
					}

					const target = follower.resolve(address, url);
					const operation = await follower.check(
						(await follower.get(target)).data,
					);

					// SAFETY: the callback and result have the declared types.
					return (await follower.finish(
						operation,
						target,
						options.onProgress as WaitOptions["onProgress"],
					)) as Result;
				}

				if (status !== follow.pending) {
					throw new ApprovalRejectedError(follower.id, proposal);
				}

				// waits before reading again
				await follower.pause();
			}
		};
	}
}

type CallFor<Api extends Contract, Id extends EndpointId<Api>> = OperationCall<
	EndpointInfo<Api, Id>["response"],
	EndpointProblem<Api, Id>,
	OperationResult<Api, Id>,
	ProgressOf<Api, Id>,
	ProposalOf<Api, Id>
>;

/** Used by generated code, for endpoints with `operation`. */
export const callOperation = <Api extends Contract, Id extends EndpointId<Api>>(
	client: ContractClient,
	descriptor: EndpointDescriptor & { readonly id: Id },
	input: RequestInput,
	options: CallOptions = {},
): CallFor<Api, Id> =>
	new OperationCall({
		client,
		descriptor,
		first: client.run(descriptor, input, options),
		options,
	});

/** Used by generated code, for operations that agents may start with approval. */
export const callApprovableOperation = <
	Api extends Contract,
	Id extends EndpointId<Api>,
>(
	client: ContractClient,
	descriptor: EndpointDescriptor & { readonly id: Id },
	follow: ApprovalFollow,
	input: RequestInput,
	options: CallOptions = {},
): ApprovableOperationCall<
	EndpointInfo<Api, Id>["response"],
	EndpointProblem<Api, Id>,
	OperationResult<Api, Id>,
	ProgressOf<Api, Id>,
	ProposalOf<Api, Id>
> =>
	new ApprovableOperationCall(
		{
			client,
			descriptor,
			first: client.run(descriptor, input, options),
			options,
		},
		follow,
	);

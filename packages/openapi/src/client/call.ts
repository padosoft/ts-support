import type { Problem } from "../index";

import type { AnyProblem, ApiError } from "./api-error";
import type { ConnectionError } from "./connection-error";

/** One successful answer, with its status. */
export type Success<Responses> = {
	readonly [Status in keyof Responses]: {
		readonly data: Responses[Status] extends { readonly body: infer Body }
			? Body
			: never;
		readonly error?: undefined;
		readonly ok: true;
		readonly response: Response;
		readonly status: Status;
	};
}[keyof Responses];

export interface Failure<Body extends Problem> {
	readonly data?: undefined;
	readonly error: ApiError<AnyProblem | Body> | ConnectionError;
	readonly ok: false;
}

export type SafeResult<Responses, Body extends Problem> =
	Failure<Body> | Success<Responses>;

type DataOf<Responses> = Success<Responses>["data"];

/**
 * A request in progress. Await it to get the data, or `await call.safe()` to
 * get a typed result that never throws. The request starts immediately.
 *
 * @example
 * const notes = await api.notes.list();
 * const result = await api.notes.list().safe();
 * if (!result.ok) { ... }
 */
export class ApiCall<Responses, Body extends Problem>
	implements PromiseLike<DataOf<Responses>>
{
	readonly #result: Promise<SafeResult<Responses, Body>>;

	constructor(result: Promise<SafeResult<Responses, Body>>) {
		this.#result = result;
	}

	/** Never throws: check `ok`, then `status` or `error`. */
	async safe(): Promise<SafeResult<Responses, Body>> {
		return await this.#result;
	}

	// biome-ignore lint/suspicious/noThenProperty: being awaitable is the purpose of this class
	then<Fulfilled = DataOf<Responses>, Rejected = never>(
		onFulfilled?:
			| ((data: DataOf<Responses>) => Fulfilled | PromiseLike<Fulfilled>)
			| null,
		onRejected?: ((reason: unknown) => PromiseLike<Rejected> | Rejected) | null,
	): Promise<Fulfilled | Rejected> {
		const data = this.#result.then((result) => {
			if (result.ok) {
				return result.data;
			}
			throw result.error;
		});
		// implements the `then` contract itself
		return data.then(onFulfilled, onRejected);
	}
}

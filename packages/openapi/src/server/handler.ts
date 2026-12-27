import type {
	BuiltInErrorCode,
	Contract,
	EndpointId,
	EndpointInfo,
	EndpointProblem,
	ProblemExtra,
} from "../index";

import type { Actor } from "./actor";
import type { Subject } from "./policy";

type Awaitable<Value> = Promise<Value> | Value;

/** The answer of a handler. Made only by `reply`. */
export interface Reply<Id extends string = string> {
	readonly body: unknown;
	readonly endpointId: Id;
	readonly headers: Headers;
	readonly status: number;
}

type Responses<Api extends Contract, Id extends EndpointId<Api>> = EndpointInfo<
	Api,
	Id
>["response"];

type ReplyArguments<Response> = Response extends {
	readonly headers: infer ResponseHeaders;
	readonly replyBody: infer Body;
}
	? [Body] extends [undefined]
		? [ResponseHeaders] extends [undefined]
			? [body?: undefined, init?: ReplyInit]
			: [
					body: undefined,
					init: ReplyInit & { readonly headers: ResponseHeaders },
				]
		: [ResponseHeaders] extends [undefined]
			? [body: Body, init?: ReplyInit]
			: [body: Body, init: ReplyInit & { readonly headers: ResponseHeaders }]
	: never;

export interface ReplyInit {
	readonly headers?: Readonly<Record<string, string>>;
}

type DetailsOf<Problem, Code> = Problem extends {
	readonly code: Code;
	readonly details?: infer Details;
}
	? Details
	: never;

type FailExtra<Details> = Omit<ProblemExtra, "details"> &
	([Exclude<Details, undefined>] extends [never]
		? { readonly details?: undefined }
		: { readonly details: Exclude<Details, undefined> });

type FailArguments<Details> = [Exclude<Details, undefined>] extends [never]
	? [extra?: FailExtra<Details>]
	: [extra: FailExtra<Details>];

/** What a handler receives. */
export interface HandlerArguments<
	Api extends Contract,
	Id extends EndpointId<Api>,
	Context,
> {
	/** Who is calling, when the server has `resolveActor`. */
	readonly actor: Actor | undefined;
	readonly context: Context;
	/**
	 * Stops the handler and answers with an error declared by the endpoint, or
	 * with a built-in one such as `notFound` or `preconditionFailed`.
	 */
	readonly fail: <
		Code extends BuiltInErrorCode | EndpointProblem<Api, Id>["code"],
	>(
		code: Code,
		...extra: FailArguments<DetailsOf<EndpointProblem<Api, Id>, Code>>
	) => never;
	/** Value of `If-Match` on an endpoint with `concurrency`. Check it again where you write. */
	readonly ifMatch: string | undefined;
	/** The validated request: `params`, `query`, `headers`, `cookies` and `body`. */
	readonly input: EndpointInfo<Api, Id>["request"]["parsed"];
	/**
	 * Value of `Last-Event-ID`. On a stream endpoint, call
	 * `fail("positionExpired")` when the events after it are no longer kept.
	 */
	readonly lastEventId: string | undefined;
	/** Builds the answer for one of the declared statuses. */
	readonly reply: <Status extends keyof Responses<Api, Id> & number>(
		status: Status,
		...rest: ReplyArguments<Responses<Api, Id>[Status]>
	) => Reply<Id>;
	readonly request: Request;
	/** What `subjectResolver` loaded. */
	readonly subject: Subject | undefined;
}

/** The code behind one endpoint. Made with `implementer.handler`. */
export interface Handler<Id extends string = string, Context = unknown> {
	readonly "~definedBy": "handler";
	readonly id: Id;
	readonly run: (args: RunArguments<Context>) => Awaitable<Reply<Id>>;
}

/** Untyped form of {@link HandlerArguments}, used inside the server. */
export interface RunArguments<Context> {
	readonly actor: Actor | undefined;
	readonly context: Context;
	readonly fail: (code: string, extra?: ProblemExtra) => never;
	readonly ifMatch: string | undefined;
	readonly input: unknown;
	readonly lastEventId: string | undefined;
	readonly reply: (status: number, body?: unknown, init?: ReplyInit) => Reply;
	readonly request: Request;
	readonly subject: Subject | undefined;
}

export interface Implementer<Api extends Contract, Context> {
	/**
	 * Writes the code of one endpoint. Keep one handler per file.
	 *
	 * @example
	 * export const getBook = api.handler("books.get", async ({ context, fail, input, reply }) => {
	 *   const book = await context.store.books.find(input.params.id);
	 *   return book ? reply(200, book) : fail("bookNotFound");
	 * });
	 */
	readonly handler: <Id extends EndpointId<Api>>(
		id: Id,
		run: (args: HandlerArguments<Api, Id, Context>) => Awaitable<Reply<Id>>,
	) => Handler<Id, Context>;
}

/**
 * Prepares the helper that writes handlers for a contract.
 *
 * @example
 * export const api = createImplementer<AppContext>()(apiContract);
 */
export const createImplementer =
	<Context>() =>
	<Api extends Contract>(_contract: Api): Implementer<Api, Context> => ({
		handler: <Id extends EndpointId<Api>>(
			id: Id,
			run: (args: HandlerArguments<Api, Id, Context>) => Awaitable<Reply<Id>>,
		): Handler<Id, Context> => ({
			"~definedBy": "handler",
			id,
			// SAFETY: the server builds the arguments from this same endpoint's definition and validates `input` with its schemas.
			run: run as unknown as Handler<Id, Context>["run"],
		}),
	});

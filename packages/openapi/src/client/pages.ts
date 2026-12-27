import type {
	Contract,
	EndpointId,
	EndpointInfo,
	EndpointProblem,
	Pagination,
	Problem,
	ResolveEndpoint,
} from "../index";

import { ApiCall, type SafeResult, type Success } from "./call";
import type { CallOptions, ContractClient } from "./client";
import { ConnectionError } from "./connection-error";
import type { EndpointDescriptor, RequestInput } from "./descriptor";
import {
	nextPosition,
	type PageFields,
	readField,
	readPosition,
	withPosition,
} from "./page-position";

export type { PageFields } from "./page-position";

type ItemsName<Config> = Config extends {
	readonly response: { readonly items: infer Name };
}
	? Name
	: Config extends { readonly items: infer Name }
		? Name
		: never;

type ItemsOf<Body, Name> = Name extends keyof Body
	? Body[Name] extends readonly (infer Item)[]
		? Item
		: never
	: never;

type PageBody<Api extends Contract, Id extends EndpointId<Api>> = Success<
	EndpointInfo<Api, Id>["response"]
>["data"];

/** One item of the list an endpoint returns a page at a time. */
export type PageItem<
	Api extends Contract,
	Id extends EndpointId<Api>,
> = ResolveEndpoint<Api, Id>["config"] extends {
	readonly pagination: Pagination<infer Config>;
}
	? ItemsOf<PageBody<Api, Id>, ItemsName<Config>>
	: never;

/**
 * A call to a paged endpoint. Await it for the first page, or iterate. The first
 * iteration uses the page this call already asked for.
 */
export class PagedCall<Responses, Body extends Problem, Item> extends ApiCall<
	Responses,
	Body
> {
	/** Walks the pages from the start. */
	readonly pages: () => AsyncGenerator<
		Success<Responses>["data"],
		void,
		undefined
	>;
	/** Walks the items of every page. */
	readonly items: () => AsyncGenerator<Item, void, undefined>;

	constructor(
		id: string,
		fields: PageFields,
		input: RequestInput,
		send: (input: RequestInput) => Promise<SafeResult<Responses, Body>>,
		signal: AbortSignal | undefined,
	) {
		const first = send(input);
		super(first);
		let unused = true;

		const stopIfAborted = (): void => {
			if (signal?.aborted) {
				throw new ConnectionError(id, "aborted", signal.reason);
			}
		};

		const pages = async function* pages(): AsyncGenerator<
			Success<Responses>["data"],
			void,
			undefined
		> {
			let pending = unused ? first : undefined;
			unused = false;
			let position: number | string | undefined;
			const seen = new Set<unknown>();
			let current = input;

			for (;;) {
				stopIfAborted();
				// pages follow each other
				const result = await (pending ?? send(current));
				pending = undefined;

				if (!result.ok) {
					throw result.error;
				}

				yield result.data;
				position = nextPosition(fields, result.data, current);

				if (position === undefined) {
					return;
				}

				seen.add(readPosition(fields, current));

				if (seen.has(position)) {
					throw new ConnectionError(
						id,
						"unexpectedAnswer",
						`The server repeated the cursor "${position}".`,
					);
				}

				current = withPosition(fields, current, position);
			}
		};

		this.pages = pages;
		this.items = async function* items() {
			for await (const page of pages()) {
				const list = readField(page, fields.items);

				for (const item of Array.isArray(list) ? list : []) {
					stopIfAborted();
					// SAFETY: the generated call names the items field of this endpoint's page.
					yield item as Item;
				}
			}
		};
	}
}

/** Used by generated code, for endpoints with `pagination`. */
export const callPages = <Api extends Contract, Id extends EndpointId<Api>>(
	client: ContractClient,
	descriptor: EndpointDescriptor & { readonly id: Id },
	fields: PageFields,
	input: RequestInput,
	options: CallOptions = {},
): PagedCall<
	EndpointInfo<Api, Id>["response"],
	EndpointProblem<Api, Id>,
	PageItem<Api, Id>
> =>
	new PagedCall(
		descriptor.id,
		fields,
		input,
		(next) => client.run(descriptor, next, options),
		options.signal,
	);

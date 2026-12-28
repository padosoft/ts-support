/**
 * Walks the paginated endpoints of an `OpenApiClient`, by cursor or by offset.
 */
import type { Client, FetchOptions, FetchResponse } from "openapi-fetch";
import type { MediaType } from "openapi-typescript-helpers";
import type {
	ClientMethodReturn,
	OpenApiPaths,
	ReturnTypeFromClientMethod,
} from "./types/base";

/** Any `OpenApiClient` over these paths. */
export interface PagedClient<Paths extends OpenApiPaths> {
	readonly instance: Readonly<Client<Paths, MediaType>>;
}

/** The operation of the `GET` of a path. */
export type GetOperation<
	Paths,
	Path extends keyof Paths,
> = Paths[Path] extends {
	get: infer Operation;
}
	? Operation
	: never;

type DataOf<Operation> =
	Operation extends Record<string | number, unknown>
		? FetchResponse<Operation, Record<never, never>, MediaType>["data"]
		: never;

/** A body as it arrives. Some generators wrap its type in `{ schema }`. */
type BodySchema<Data> = [keyof Data] extends ["schema"]
	? Data extends { schema: infer Schema }
		? Schema
		: Data
	: Data;

/** The body of a page of a path. */
export type PageBody<Paths, Path extends keyof Paths> = BodySchema<
	NonNullable<DataOf<GetOperation<Paths, Path>>>
>;

/** The names of the query parameters of a path. */
export type QueryName<Paths, Path extends keyof Paths> =
	GetOperation<Paths, Path> extends { parameters: { query?: infer Query } }
		? keyof NonNullable<Query> & string
		: never;

/** The names of the arrays of a page. */
export type ItemsName<Body> = {
	[Name in keyof Body]-?: NonNullable<Body[Name]> extends readonly unknown[]
		? Name
		: never;
}[keyof Body] &
	string;

/** One item of the array of a page. */
export type ItemOf<Body, Name extends keyof Body> =
	NonNullable<Body[Name]> extends readonly (infer Item)[] ? Item : never;

/** The options of the request: needed when the path has required parameters. */
export type PageRequest<Paths, Path extends keyof Paths> =
	Record<never, never> extends FetchOptions<GetOperation<Paths, Path>>
		? { init?: FetchOptions<GetOperation<Paths, Path>> | undefined }
		: { init: FetchOptions<GetOperation<Paths, Path>> };

/** How `pagesOf` walks a list: the names are those of the endpoint. */
export type PagesOptions<
	Paths,
	Path extends keyof Paths,
	Items extends string,
> = PageRequest<Paths, Path> & {
	/** The array of each page that holds its items. */
	items: Items;
	/** Stops the walk and the request in flight. */
	signal?: AbortSignal | undefined;
} & (
		| {
				style: "cursor";
				/** The query parameter that asks for a page. */
				cursor: QueryName<Paths, Path>;
				/** The field of a page with the cursor of the next one. */
				next: keyof PageBody<Paths, Path> & string;
		  }
		| {
				style: "offset";
				/** The query parameter that says where a page starts. */
				offset: QueryName<Paths, Path>;
				/** The field of a page with the number of items in all. */
				total: keyof PageBody<Paths, Path> & string;
		  }
	);

/** A list that is read a page at a time. Each walk starts from the beginning. */
export interface Pages<Body, Item> {
	pages: () => AsyncGenerator<Body, void, undefined>;
	items: () => AsyncGenerator<Item, void, undefined>;
}

/** The parts of a client that are not public, used with its consent. */
interface Internals {
	wrapFetchCall: (
		promise: Promise<ClientMethodReturn>,
	) => Promise<ReturnTypeFromClientMethod<ClientMethodReturn>>;
}

/** The part of the request options that a walk changes. */
interface PageInit {
	params?: { query?: object };
	signal?: AbortSignal | null;
}

const readField = (value: unknown, name: string): unknown =>
	typeof value === "object" && value !== null
		? Reflect.get(value, name)
		: undefined;

const throwIfAborted = (signal: AbortSignal | null | undefined): void => {
	if (signal?.aborted) {
		throw (
			signal.reason ??
			Object.assign(new Error("The operation was aborted."), {
				name: "AbortError",
			})
		);
	}
};

/**
 * Walks a paginated `GET`. Nothing is asked before the walk starts. A failed
 * page throws as `wrapFetchCall` of the client does.
 *
 * @param client - The client, usually `this` in a method of your subclass.
 * @param path - The path of the list.
 * @param options - The names the endpoint uses, and the options of the request.
 * @returns `pages()` and `items()`.
 * @throws {Error} While walking, when the server repeats a cursor or the signal
 *   is aborted.
 *
 * @example
 * ```ts
 * const stories = pagesOf(this, "/stories", {
 *   style: "cursor", cursor: "cursor", next: "next_cursor", items: "data",
 * });
 * for await (const story of stories.items()) { ... }
 * ```
 */
export function pagesOf<
	Paths extends OpenApiPaths,
	Path extends keyof Paths & string,
	Items extends ItemsName<PageBody<Paths, Path>>,
>(
	client: PagedClient<Paths>,
	path: Path,
	options: PagesOptions<Paths, Path, Items>,
): Pages<
	PageBody<Paths, Path>,
	ItemOf<PageBody<Paths, Path>, Items & keyof PageBody<Paths, Path>>
> {
	// SAFETY: the signature has checked the options against the path.
	const init = (options.init ?? {}) as PageInit;
	const signal = options.signal ?? init.signal;
	const name = options.style === "cursor" ? options.cursor : options.offset;

	async function* pages(): AsyncGenerator<unknown, void, undefined> {
		// SAFETY: `wrapFetchCall` is protected, and this is part of the client.
		const owner = client as unknown as Internals;
		// SAFETY: openapi-fetch takes any path; the types are only for callers.
		const get = client.instance.GET as unknown as (
			path: string,
			init: object,
		) => Promise<ClientMethodReturn>;
		const seen = new Set<unknown>();
		let current = signal ? { ...init, signal } : init;

		for (;;) {
			throwIfAborted(signal);
			// pages follow each other
			const page: unknown = await owner.wrapFetchCall(get(path, current));
			yield page;

			const position = readField(current.params?.query, name);
			let next: number | string;

			if (options.style === "cursor") {
				const cursor = readField(page, options.next);
				if (typeof cursor !== "string" || cursor === "") return;
				seen.add(position);
				if (seen.has(cursor)) {
					throw new Error(`The server repeated the cursor "${cursor}".`);
				}
				next = cursor;
			} else {
				const items = readField(page, options.items);
				const count = Array.isArray(items) ? items.length : 0;
				const total = readField(page, options.total);
				next = Number(position ?? 0) + count;
				// An empty page ends the walk, whatever the total says.
				if (count === 0 || (typeof total === "number" && next >= total)) return;
			}

			current = {
				...current,
				params: {
					...current.params,
					query: { ...current.params?.query, [name]: next },
				},
			};
		}
	}

	async function* items(): AsyncGenerator<unknown, void, undefined> {
		for await (const page of pages()) {
			const list = readField(page, options.items);

			for (const item of Array.isArray(list) ? list : []) {
				throwIfAborted(signal);
				yield item;
			}
		}
	}

	// SAFETY: a page and its items have the types that the path declares.
	return { pages, items } as Pages<
		PageBody<Paths, Path>,
		ItemOf<PageBody<Paths, Path>, Items & keyof PageBody<Paths, Path>>
	>;
}

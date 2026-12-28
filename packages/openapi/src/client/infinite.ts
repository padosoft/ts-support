import type { RequestInput } from "./descriptor";
import {
	nextPosition,
	type PageFields,
	readPosition,
	withPosition,
} from "./page-position";

/** `null` asks for the first page of a cursor list. */
export type PageParam = number | string | null;

/** The options of an infinite query, without its key. */
export interface InfinitePages<Page> {
	readonly getNextPageParam: (
		lastPage: Page,
		pages: Page[],
		lastPageParam: PageParam,
		allPageParams: PageParam[],
	) => PageParam | undefined;
	readonly initialPageParam: PageParam;
	readonly queryFn: (context: {
		readonly pageParam: PageParam;
		readonly signal: AbortSignal;
	}) => Promise<Page>;
}

/**
 * What `infiniteQueryOptions` of TanStack Query needs for a paged endpoint. Add
 * the `queryKey`. A server that repeats a cursor ends the list.
 *
 * @example
 * infiniteQueryOptions({
 *   ...infinitePages(fields, input, (next, options) => client.notes.list(next, options)),
 *   queryKey: ["notes", "list", "pages", input],
 * });
 */
export const infinitePages = <Input extends RequestInput, Page>(
	fields: PageFields,
	input: Input,
	load: (
		input: Input,
		options: { readonly signal: AbortSignal },
	) => PromiseLike<Page>,
): InfinitePages<Page> => {
	const at = (param: PageParam): Input =>
		param === null ? input : withPosition(fields, input, param);
	const start = readPosition(fields, input);

	return {
		getNextPageParam: (lastPage, _pages, lastPageParam, allPageParams) => {
			const next = nextPosition(fields, lastPage, at(lastPageParam));

			return next === undefined || allPageParams.includes(next)
				? undefined
				: next;
		},
		initialPageParam:
			typeof start === "string" || typeof start === "number" ? start : null,
		queryFn: async ({ pageParam, signal }) =>
			await load(at(pageParam), { signal }),
	};
};

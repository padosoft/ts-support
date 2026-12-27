import { checkKeys, type NoUnknownKeys } from "./check-keys";

export interface PageLimits {
	readonly default: number;
	readonly max: number;
}

/** Pages found with an opaque cursor. They stay correct while items are added. */
export interface CursorPaginationConfig {
	readonly limits?: PageLimits;
	/** Query parameters. */
	readonly request: { readonly cursor: string; readonly limit: string };
	/** Response fields: the items, and the cursor of the next page or `null`. */
	readonly response: { readonly items: string; readonly next: string };
	readonly style: "cursor";
}

/** Pages found by how many items to skip, for tables that show page numbers. */
export interface OffsetPaginationConfig {
	readonly limits?: PageLimits;
	readonly request: { readonly limit: string; readonly offset: string };
	readonly response: { readonly items: string; readonly total: string };
	readonly style: "offset";
}

/** The short form of offset pages. */
export interface FlatPaginationConfig {
	/** Response field with the items of the page. */
	readonly items: string;
	/** Query parameter with the most items to return. */
	readonly limit: string;
	/** Query parameter with how many items to skip. */
	readonly offset: string;
	/** Response field with the number of items in all pages. */
	readonly total: string;
}

export type PaginationConfig =
	CursorPaginationConfig | FlatPaginationConfig | OffsetPaginationConfig;

/** How a list is read one page at a time. Made with {@link definePagination}. */
export interface Pagination<
	Config extends PaginationConfig = PaginationConfig,
> {
	readonly "~definedBy": "definePagination";
	readonly def: Config;
}

type CursorNames = CursorPaginationConfig["response"];
type OffsetNames = OffsetPaginationConfig["response"];

/** Unknown keys of a pagination and of the objects inside it. */
type CheckPagination<Config> = Config extends { readonly style: "cursor" }
	? NoUnknownKeys<Config, keyof CursorPaginationConfig> & {
			readonly limits?: NoUnknownKeys<LimitsOf<Config>, keyof PageLimits>;
			readonly response: NoUnknownKeys<ResponseOf<Config>, keyof CursorNames>;
		}
	: Config extends { readonly style: "offset" }
		? NoUnknownKeys<Config, keyof OffsetPaginationConfig> & {
				readonly limits?: NoUnknownKeys<LimitsOf<Config>, keyof PageLimits>;
				readonly response: NoUnknownKeys<ResponseOf<Config>, keyof OffsetNames>;
			}
		: NoUnknownKeys<Config, keyof FlatPaginationConfig>;

type LimitsOf<Config> = Config extends { readonly limits: infer Limits }
	? Limits
	: object;
type ResponseOf<Config> = Config extends { readonly response: infer Names }
	? Names
	: object;

const checkPaginationKeys = (config: PaginationConfig): void => {
	const where = "definePagination";

	if (!("style" in config)) {
		checkKeys(
			config,
			{ items: true, limit: true, offset: true, total: true },
			where,
		);
		return;
	}

	const { style } = config;

	if (style !== "cursor" && style !== "offset") {
		throw new Error(
			`Expected the style of ${where} to be "cursor" or "offset", found ${JSON.stringify(style)}.`,
		);
	}

	const isCursor = style === "cursor";
	checkKeys(
		config,
		{ limits: true, request: true, response: true, style: true },
		where,
	);
	checkKeys(
		config.limits,
		{ default: true, max: true },
		`\`limits\` of ${where}`,
	);
	checkKeys(
		config.request,
		isCursor ? { cursor: true, limit: true } : { limit: true, offset: true },
		`\`request\` of ${where}`,
	);
	checkKeys(
		config.response,
		isCursor ? { items: true, next: true } : { items: true, total: true },
		`\`response\` of ${where}`,
	);
};

/**
 * Names the fields that every paged list of an API shares. The schemas stay in
 * your own library: `openapi check` fails when an endpoint that uses this
 * lacks one of the fields, and OpenAPI tells readers how to get the next page.
 *
 * @throws {Error} When the limits are not positive whole numbers with `default` up to `max`.
 * @example
 * const pages = definePagination({
 *   style: "cursor",
 *   request: { cursor: "cursor", limit: "limit" },
 *   response: { items: "items", next: "next_cursor" },
 *   limits: { default: 25, max: 100 },
 * });
 * defineEndpoint({ pagination: pages, method: "GET", path: "/", ... });
 */
export const definePagination = <const Config extends PaginationConfig>(
	config: Config & CheckPagination<Config>,
): Pagination<Config> => {
	const written: PaginationConfig = config;
	checkPaginationKeys(written);
	const limits = "limits" in written ? written.limits : undefined;

	if (
		limits &&
		!(
			Number.isInteger(limits.default) &&
			Number.isInteger(limits.max) &&
			limits.default > 0 &&
			limits.default <= limits.max
		)
	) {
		throw new Error(
			`Expected positive whole limits with default up to max, found ${JSON.stringify(limits)}.`,
		);
	}

	return { "~definedBy": "definePagination", def: config };
};

/** The names of a pagination, in one shape whatever form it was written in. */
export type PaginationFields =
	| {
			readonly cursor: string;
			readonly items: string;
			readonly limit: string;
			readonly next: string;
			readonly style: "cursor";
	  }
	| {
			readonly items: string;
			readonly limit: string;
			readonly offset: string;
			readonly style: "offset";
			readonly total: string;
	  };

/** Reads the names a pagination uses. */
export const paginationFields = (
	config: PaginationConfig,
): PaginationFields => {
	if (!("style" in config)) {
		const { items, limit, offset, total } = config;
		return { items, limit, offset, style: "offset", total };
	}

	return config.style === "cursor"
		? { ...config.request, ...config.response, style: "cursor" }
		: { ...config.request, ...config.response, style: "offset" };
};

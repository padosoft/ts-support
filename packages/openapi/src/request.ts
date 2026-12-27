import type { Binary } from "./binary";
import { checkKeys, type KeyList, type NoUnknownKeys } from "./check-keys";
import type { AnySchema, SchemaInput } from "./schema";

type ArrayKeys<Input> = {
	[Key in keyof Input]-?: NonNullable<Input[Key]> extends readonly unknown[]
		? Key
		: never;
}[keyof Input];

/** A query whose list parameters are declared. Made with {@link defineQuery}. */
export interface Query<Schema extends AnySchema = AnySchema> {
	readonly "~definedBy": "defineQuery";
	readonly def: { readonly arrays: readonly string[]; readonly schema: Schema };
}

/**
 * Defines a query that contains lists. A URL cannot tell a list with one item
 * from a single value, so the list parameters are named here.
 *
 * @example
 * defineQuery(filtersSchema, { arrays: ["status"] })
 */
export const defineQuery = <Schema extends AnySchema>(
	schema: Schema,
	options: {
		readonly arrays: readonly (ArrayKeys<SchemaInput<Schema>> & string)[];
	},
): Query<Schema> => {
	checkKeys(options, { arrays: true }, "defineQuery");

	return {
		"~definedBy": "defineQuery",
		def: { arrays: options.arrays, schema },
	};
};

export interface RequestConfig {
	readonly body?: AnySchema | Binary;
	readonly cookies?: AnySchema;
	readonly headers?: AnySchema;
	readonly params?: AnySchema;
	readonly query?: AnySchema | Query;
}

const REQUEST_KEYS: KeyList<RequestConfig> = {
	body: true,
	cookies: true,
	headers: true,
	params: true,
	query: true,
};

/** Everything an endpoint accepts. Made with {@link defineRequest}. */
export interface RequestDefinition<
	Config extends RequestConfig = RequestConfig,
> {
	readonly "~definedBy": "defineRequest";
	readonly def: Config;
}

/**
 * Defines what an endpoint accepts: `params`, `query`, `headers`, `cookies` and `body`.
 *
 * Header names are lower case.
 *
 * @example
 * defineRequest({ params: z.object({ id: z.string() }), body: updateSchema })
 */
export const defineRequest = <const Config extends RequestConfig>(
	config: Config & NoUnknownKeys<Config, keyof RequestConfig>,
): RequestDefinition<Config> => {
	checkKeys(config, REQUEST_KEYS, "defineRequest");

	return { "~definedBy": "defineRequest", def: config };
};

/** Tells a {@link Query} apart from a plain schema. */
export const isQuery = (query: AnySchema | Query): query is Query =>
	"~definedBy" in query && query["~definedBy"] === "defineQuery";

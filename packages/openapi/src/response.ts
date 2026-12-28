import type { Binary } from "./binary";
import { checkKeys, type KeyList, type NoUnknownKeys } from "./check-keys";
import type { Example } from "./example";
import type { AnySchema, SchemaOutput } from "./schema";

export interface ResponseConfig {
	readonly body?: AnySchema | Binary;
	/** Names and meaning of the cookies this response sets. */
	readonly cookies?: AnySchema;
	readonly description: string;
	readonly examples?: readonly Example[];
	readonly headers?: AnySchema;
}

/** One successful outcome of an endpoint. Made with {@link defineResponse}. */
export interface ResponseDefinition<
	Config extends ResponseConfig = ResponseConfig,
> {
	readonly "~definedBy": "defineResponse";
	readonly def: Config;
}

const RESPONSE_KEYS: KeyList<ResponseConfig> = {
	body: true,
	cookies: true,
	description: true,
	examples: true,
	headers: true,
};

type CheckExamples<Config extends ResponseConfig> =
	Config["body"] extends AnySchema
		? { readonly examples?: readonly Example<SchemaOutput<Config["body"]>>[] }
		: unknown;

/**
 * Defines a successful response: its body, headers, cookies and examples.
 * Leave `body` out for an empty response.
 *
 * @example
 * defineResponse({ description: "The books", body: bookListSchema })
 */
export const defineResponse = <const Config extends ResponseConfig>(
	config: Config &
		CheckExamples<Config> &
		NoUnknownKeys<Config, keyof ResponseConfig>,
): ResponseDefinition<Config> => {
	checkKeys(config, RESPONSE_KEYS, "defineResponse");

	return { "~definedBy": "defineResponse", def: config };
};

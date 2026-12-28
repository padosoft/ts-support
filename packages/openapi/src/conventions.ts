import { checkKeys, type KeyList, type NoUnknownKeys } from "./check-keys";
import type { Pagination } from "./pagination";

export type NameCase = "camelCase" | "snake_case";

export interface ConventionsConfig {
	/** Case of error codes, the built-in ones included. Defaults to `camelCase`. */
	readonly codeCase?: NameCase;
	/** Start of the `type` address of every problem. Without it, `urn:problem:` is used. */
	readonly errorTypeBase?: string;
	/** Case of field names, for checks and generators. Defaults to `camelCase`. */
	readonly fieldCase?: NameCase;
	/** How lists of this API are read one page at a time, for checks and generators. */
	readonly pagination?: Pagination;
	/** `required` says that an endpoint without scopes is a mistake. Read by checks. */
	readonly scopes?: "optional" | "required";
	/** `reject` answers 422 to fields that the query or body schema does not name. */
	readonly unknownFields?: "ignore" | "reject";
}

const CONVENTION_KEYS: KeyList<ConventionsConfig> = {
	codeCase: true,
	errorTypeBase: true,
	fieldCase: true,
	pagination: true,
	scopes: true,
	unknownFields: true,
};

/** Choices made once for a whole API. Made with {@link defineConventions}. */
export interface Conventions<
	Config extends ConventionsConfig = ConventionsConfig,
> {
	readonly "~definedBy": "defineConventions";
	readonly def: Config;
}

/**
 * Sets the naming and error choices of a project. Pass the result to `defineApi`.
 * An API without conventions uses camelCase codes and dotted issue paths.
 *
 * @example
 * export const conventions = defineConventions({
 *   codeCase: "snake_case",
 *   fieldCase: "snake_case",
 *   errorTypeBase: "https://docs.example/errors/",
 *   unknownFields: "reject",
 * });
 */
export const defineConventions = <const Config extends ConventionsConfig>(
	config: Config & NoUnknownKeys<Config, keyof ConventionsConfig>,
): Conventions<Config> => {
	checkKeys(config, CONVENTION_KEYS, "defineConventions");

	return { "~definedBy": "defineConventions", def: config };
};

/**
 * Writes a camelCase name in the case of the conventions.
 *
 * @example
 * toCodeCase("validationFailed", "snake_case"); // "validation_failed"
 */
export const toCodeCase = (name: string, codeCase?: NameCase): string =>
	codeCase === "snake_case"
		? name.replaceAll(/[A-Z]/gu, (letter) => `_${letter.toLowerCase()}`)
		: name;

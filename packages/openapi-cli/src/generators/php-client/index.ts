import { createOutput, type Generator, type Output } from "../types";
import { build } from "./build";
import { type PhpClientOptions, phpClientOptionsSchema } from "./options";

export type { PhpClientOptions } from "./options";

/**
 * Writes a PHP client over Laravel's HTTP client. Its behaviour lives in
 * `Padosoft\OpenApi\Client` of `padosoft/laravel-openapi`.
 */
export const phpClientGenerator: Generator<PhpClientOptions> = {
	check: (model, options) => build(model, options).findings,
	generate: (model, options) => build(model, options).files,
	// No `language`: the server checks the values, so a client needs no `serverRules`.
	name: "php-client",
	optionsSchema: phpClientOptionsSchema,
};

/**
 * An entry of `outputs` for the PHP client.
 *
 * @example
 * phpClient({ dir: "../connector/generated", namespace: "Padosoft\\Editorial\\Api" })
 */
export const phpClient = ({
	dir,
	...options
}: PhpClientOptions & { readonly dir: string }): Output =>
	createOutput(phpClientGenerator, options, { dir });

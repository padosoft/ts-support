import { createOutput, type Generator, type Output } from "../types";
import { build } from "./build";
import { type LaravelServerOptions, laravelOptionsSchema } from "./options";

export type {
	LaravelHandlers,
	LaravelServerOptions,
	LaravelSubject,
} from "./options";

/** Writes the Laravel server that `padosoft/laravel-openapi` runs. */
export const laravelServerGenerator: Generator<LaravelServerOptions> = {
	check: (model, options) => build(model, options).findings,
	generate: (model, options) => build(model, options).files,
	language: "php",
	name: "laravel-server",
	optionsSchema: laravelOptionsSchema,
};

/**
 * An entry of `outputs` for the Laravel server.
 *
 * @example
 * laravelServer({ dir: "apps/platform/generated", namespace: "App\\Api" })
 */
export const laravelServer = ({
	dir,
	...options
}: LaravelServerOptions & { readonly dir: string }): Output =>
	createOutput(laravelServerGenerator, options, { dir });

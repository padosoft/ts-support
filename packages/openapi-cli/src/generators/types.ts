import type { AnySchema } from "@padosoft/openapi";
import type { ApiModel } from "@padosoft/openapi/model";

import type { Finding } from "../findings";

/** One file that a generator wants written. */
export interface GeneratedFile {
	readonly content: string;
	/** "generated" is overwritten; "scaffold" is created once and then belongs to the project. */
	readonly ownership: "generated" | "scaffold";
	/** Relative to the output folder, with forward slashes. */
	readonly path: string;
	/**
	 * For a format that cannot hold the generated header, such as JSON: whether
	 * the text on disk is an earlier version of this file, so it may be replaced
	 * although no manifest records it.
	 */
	readonly replaces?: (current: string) => boolean;
}

/**
 * Writes one target from the model. `generate` must be a pure function: the
 * same input gives the same bytes on every system, without clock or network.
 */
export interface Generator<Options = unknown> {
	/** Problems only this target has, such as a reserved word used as a field. */
	check?(model: ApiModel, options: Options): readonly Finding[];
	generate(model: ApiModel, options: Options): readonly GeneratedFile[];
	/** Language of the server or client written. `php` turns on the opaque rule check. */
	readonly language?: string;
	readonly name: string;
	readonly optionsSchema: AnySchema;
}

/** One entry of `outputs`: a generator, its options and the only folder it may write in. */
export interface Output {
	/** Folder relative to the config file. */
	readonly dir: string;
	readonly generator: Generator;
	/** Tells this output apart from others in the manifest of the folder. */
	readonly key: string;
	readonly options: unknown;
}

/** Makes an entry of `outputs` for a generator of your own. */
export const createOutput = <Options>(
	generator: Generator<Options>,
	options: Options,
	{ dir, key = generator.name }: { dir: string; key?: string },
): Output => ({ dir, generator, key, options });

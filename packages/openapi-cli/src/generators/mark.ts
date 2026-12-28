import { createRequire } from "node:module";

import { isRecord } from "../json";

/**
 * A key that every copy of this package shares, so that the generator a config
 * imports is recognised by the command of another copy.
 */
const MARK = Symbol.for("@padosoft/openapi-cli.generator");

/** The generators whose options are filled in from the rest of the config. */
export type OwnGenerator = "agentGuide" | "document" | "typescriptClient";

/** What a generator of this package says about itself. */
export interface GeneratorMark {
	readonly kind: OwnGenerator;
	readonly version: string;
}

// The same folders lead to the file from the sources and from `dist`.
const manifest: unknown = createRequire(import.meta.url)("../../package.json");

/** The version of this copy of the package. */
export const VERSION: string = isRecord(manifest)
	? String(manifest["version"])
	: "unknown";

/** Marks a generator of this package. */
export const markOwn = <Generator extends object>(
	kind: OwnGenerator,
	generator: Generator,
): Generator =>
	Object.assign(generator, { [MARK]: { kind, version: VERSION } });

/** The mark of a generator of this package, of any copy. */
export const readMark = (generator: object): GeneratorMark | undefined =>
	// SAFETY: only `markOwn` of this package sets this key.
	(generator as { readonly [MARK]?: GeneratorMark })[MARK];

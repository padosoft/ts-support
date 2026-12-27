import { checkKeys } from "./check-keys";

export interface BinaryConfig {
	/** Accepted or produced media types, for example `application/pdf`. */
	readonly contentTypes: readonly [string, ...string[]];
	/** Largest accepted size in bytes. */
	readonly maxBytes?: number;
}

/** A body made of raw bytes instead of JSON. Made with {@link defineBinary}. */
export interface Binary {
	readonly "~definedBy": "defineBinary";
	readonly def: BinaryConfig;
}

/**
 * Defines a body made of raw bytes, for uploads and downloads.
 *
 * @example
 * defineBinary({ contentTypes: ["application/pdf"], maxBytes: 10_000_000 })
 */
export const defineBinary = (config: BinaryConfig): Binary => {
	checkKeys(config, { contentTypes: true, maxBytes: true }, "defineBinary");

	return { "~definedBy": "defineBinary", def: config };
};

/** Tells a binary body apart from a schema. */
export const isBinary = (body: object | undefined): body is Binary =>
	body !== undefined &&
	"~definedBy" in body &&
	body["~definedBy"] === "defineBinary";

import path from "node:path";

import { createOpenApiDocument } from "@padosoft/openapi/document";

import { isRecord } from "../json";
import { toPosix } from "../paths";
import { markOwn } from "./mark";
import { optionsSchema } from "./options-schema";
import { createOutput, type Generator, type Output } from "./types";

/** Options of the OpenAPI document. */
export interface DocumentOptions {
	/** Relative to the output folder. */
	readonly file: string;
	readonly openapi?: "3.1";
	/** Left out, the `serverUrl` of the config, or `/`. */
	readonly serverUrl?: string;
}

/** JSON holds no header, so this field of `info` says who wrote a document. */
const MARK = "x-generated-by";
const WRITER = "@padosoft/openapi-cli";

const isOwnDocument = (current: string): boolean => {
	try {
		const parsed: unknown = JSON.parse(current);
		const info = isRecord(parsed) ? parsed["info"] : undefined;
		return isRecord(info) && info[MARK] === WRITER;
	} catch {
		return false;
	}
};

/** Writes the OpenAPI document. */
export const documentGenerator: Generator<DocumentOptions> = markOwn(
	"document",
	{
		generate: (model, { file, serverUrl = "/" }) => {
			const document = createOpenApiDocument(model, {
				securitySchemes: { token: { scheme: "bearer", type: "http" } },
				servers: [{ url: serverUrl }],
			});
			return [
				{
					content: `${JSON.stringify({ ...document, info: { ...document.info, [MARK]: WRITER } }, null, "\t")}\n`,
					ownership: "generated",
					path: file,
					replaces: isOwnDocument,
				},
			];
		},
		name: "document",
		optionsSchema: optionsSchema(["file"], ["openapi", "serverUrl"]),
	},
);

/** An entry of `outputs` for the OpenAPI document. */
export const document = ({ file, ...options }: DocumentOptions): Output => {
	const target = toPosix(file);
	return createOutput(
		documentGenerator,
		{ ...options, file: path.posix.basename(target) },
		{
			dir: path.posix.dirname(target),
			key: `document:${path.posix.basename(target)}`,
		},
	);
};

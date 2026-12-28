import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";

import { type ApiModel, MODEL_VERSION } from "@padosoft/openapi/model";

import { isRecord } from "../json";
import { toPosix } from "../paths";

const toModel = (text: string, from: string): ApiModel => {
	const value: unknown = JSON.parse(text);
	if (
		!(
			isRecord(value) &&
			value["modelVersion"] === MODEL_VERSION &&
			Array.isArray(value["endpoints"]) &&
			isRecord(value["info"])
		)
	) {
		throw new Error(
			`Expected an API model of version ${MODEL_VERSION} in ${from}.`,
		);
	}
	// SAFETY: written by this command from a model of this version.
	return value as unknown as ApiModel;
};

/**
 * Reads the released model from a file, or from the baseline file as it was at
 * a git ref.
 *
 * @throws {Error} When the ref is unsafe or git does not have the file.
 */
export const readBaseline = async (
	root: string,
	baseline: string,
	against: string | undefined,
): Promise<ApiModel> => {
	// An empty ref would name the index of git, where the new baseline already is.
	if (
		against?.trim() === "" ||
		against?.startsWith("-") ||
		against?.includes(":/")
	) {
		throw new Error(`Expected a git ref or a file, found "${against}".`);
	}
	const file = path.resolve(root, against ?? baseline);
	const text = await readFile(file, "utf-8").catch(() => undefined);
	if (text !== undefined) {
		return toModel(text, against ?? baseline);
	}
	if (against === undefined) {
		throw new Error(
			`Expected a baseline at ${baseline}. Write one with \`openapi diff --write-baseline\`.`,
		);
	}
	if (against.includes(":")) {
		throw new Error(`Expected a git ref or a file, found "${against}".`);
	}
	const spec = `${against}:./${toPosix(baseline)}`;
	// An array of arguments: no shell reads the ref.
	const { error, status, stderr, stdout } = spawnSync(
		"git",
		["show", "--end-of-options", spec],
		{ cwd: root, encoding: "utf-8", maxBuffer: 64 * 1024 * 1024 },
	);
	if (error || status !== 0) {
		throw new Error(
			`Could not read ${spec} with git: ${error?.message ?? stderr.trim()}`,
		);
	}
	return toModel(stdout, spec);
};

import path from "node:path";

import type { ContractToolConfig } from "../config";
import { joinPosix, toPosix } from "../paths";
import { agentGuideGenerator } from "./agent-guide";
import { documentGenerator } from "./document";
import { readMark, VERSION } from "./mark";
import { createOutput, type Output } from "./types";
import { typescriptClientGenerator } from "./typescript-client";

/** The three outputs of the form with `clientDir`, which all share that folder. */
const fromClientDir = ({
	clientDir,
	clientName,
	contractImport,
	serverUrl,
}: ContractToolConfig): readonly Output[] => {
	if (clientDir === undefined) {
		return [];
	}
	if (!(clientName && contractImport)) {
		throw new Error(
			"Expected `clientName` and `contractImport` beside `clientDir` in the config.",
		);
	}
	const dir = toPosix(clientDir);
	return [
		createOutput(
			typescriptClientGenerator,
			{ clientName, contractImport },
			{ dir },
		),
		createOutput(
			documentGenerator,
			{
				file: "src/generated/openapi.json",
				...(serverUrl ? { serverUrl } : undefined),
			},
			{ dir, key: "document" },
		),
		createOutput(
			agentGuideGenerator,
			{ clientName, file: "AGENTS.md" },
			{ dir, key: "agentGuide" },
		),
	];
};

const toImport = (
	api: string,
	dir: string,
	name: string,
	root: string,
): { module: string; name: string } => {
	const from = path.resolve(root, dir, "src/generated");
	const target = path.resolve(root, api).replace(/\.[cm]?tsx?$/u, "");
	const module = joinPosix(path.relative(from, target));
	return { module: module.startsWith(".") ? module : `./${module}`, name };
};

/** Versions already warned about, so that one run says it once. */
const warned = new Set<string>();

const warnOtherVersions = (outputs: readonly Output[]): void => {
	for (const { generator } of outputs) {
		const version = readMark(generator)?.version;
		if (version && version !== VERSION && !warned.has(version)) {
			warned.add(version);
			process.stderr.write(
				`Warning: the config imports @padosoft/openapi-cli ${version}, and this command is ${VERSION}. Install one version.\n`,
			);
		}
	}
};

/**
 * The outputs of a config, in either form, with what they take from the rest
 * of it filled in.
 *
 * @param exportName - Name under which the `api` file exports the API.
 */
export const resolveOutputs = (
	config: ContractToolConfig,
	root: string,
	exportName = "api",
): readonly Output[] => {
	const outputs = config.outputs ?? fromClientDir(config);
	warnOtherVersions(outputs);
	const client = outputs.find(
		({ generator }) => readMark(generator)?.kind === "typescriptClient",
	);
	// SAFETY: the options of this output were made for this generator.
	const clientName = (client?.options as { clientName?: string } | undefined)
		?.clientName;
	return outputs.map((output) => {
		const { dir, generator } = output;
		// SAFETY: options of every output are objects; the schema checks them again.
		const options = output.options as Readonly<Record<string, unknown>>;
		const kind = readMark(generator)?.kind;
		let added: Record<string, unknown> = {};
		if (kind === "typescriptClient" && config.api) {
			added = {
				contractImport: toImport(config.api, dir, exportName, root),
			};
		} else if (kind === "document" && config.serverUrl) {
			added = { serverUrl: config.serverUrl };
		} else if (kind === "agentGuide" && clientName) {
			added = { clientName };
		}
		return { ...output, options: { ...added, ...options } };
	});
};

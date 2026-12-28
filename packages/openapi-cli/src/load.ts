import path from "node:path";
import { pathToFileURL } from "node:url";

import type { Contract } from "@padosoft/openapi";

import type { ContractToolConfig } from "./config";
import { isRecord } from "./json";

/** A config with its API loaded. */
export interface LoadedProject {
	readonly config: ContractToolConfig;
	/** Name under which the `api` file exports the API. */
	readonly exportName: string;
	readonly root: string;
}

const importFile = async (file: string): Promise<Record<string, unknown>> =>
	await import(pathToFileURL(file).href);

/**
 * Loads `openapi.config.ts` from a folder, and the file that `api` names.
 *
 * @throws {Error} When there is no config or no API.
 */
export const loadConfig = async (root: string): Promise<LoadedProject> => {
	const file = path.join(root, "openapi.config.ts");
	const module = await importFile(file);
	const config = module["default"];
	if (!isRecord(config)) {
		throw new Error(`Expected a default export of defineConfig in ${file}.`);
	}
	// SAFETY: the file exports the result of defineConfig; the fields used are checked where read.
	const settings = config as ContractToolConfig;
	if (settings.contract) {
		return { config: settings, exportName: "api", root };
	}
	if (!settings.api) {
		throw new Error("Expected `api` or `contract` in openapi.config.ts.");
	}
	const source = await importFile(path.resolve(root, settings.api));
	const exportName = ["api", "contract", "default"].find(
		(name) => source[name] !== undefined,
	);
	const contract = exportName ? source[exportName] : undefined;
	if (!(isRecord(contract) && contract["~definedBy"] === "defineContract")) {
		throw new Error(
			`Expected ${settings.api} to export the result of defineApi as \`api\`.`,
		);
	}
	return {
		// SAFETY: defineApi made this value, as its mark says.
		config: { ...settings, contract: contract as unknown as Contract },
		exportName: exportName ?? "api",
		root,
	};
};

import { buildApiModel } from "@padosoft/openapi/model";

import type { ContractToolConfig } from "./config";
import { resolveOutputs } from "./generators/resolve-outputs";
import { joinPosix } from "./paths";
import { requireContract } from "./settings";

/**
 * Generates every file that comes from the API, without writing anything.
 *
 * @returns File contents by path: relative to `clientDir` in the form with
 * `clientDir`, and to the config file in the form with `outputs`.
 */
export const generateFiles = (
	config: ContractToolConfig,
	root: string = process.cwd(),
): ReadonlyMap<string, string> => {
	const model = buildApiModel(requireContract(config), {
		converters: config.converters,
	});
	const files = new Map<string, string>();
	for (const { dir, generator, options } of resolveOutputs(config, root)) {
		for (const file of generator.generate(model, options)) {
			files.set(
				config.outputs ? joinPosix(dir, file.path) : file.path,
				file.content,
			);
		}
	}
	return files;
};

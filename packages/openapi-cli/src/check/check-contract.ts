import { listEndpoints } from "@padosoft/openapi";

import { applyAllow } from "../allow";
import type { ContractToolConfig } from "../config";
import { readDefinitionExtras } from "../definitions";
import type { Finding } from "../findings";
import { createLocator } from "../locate";
import { requireContract } from "../settings";
import { checkBasics } from "./check-basics";
import { checkEvents } from "./check-events";
import { checkExamples } from "./check-examples";
import { checkNames } from "./check-names";
import { checkOpaqueRules } from "./check-opaque";
import { checkPagination } from "./check-pagination";
import { checkResponseSchemas } from "./check-response-schemas";
import { checkSchemas } from "./check-schemas";
import { checkTexts } from "./check-texts";
import { createContext } from "./context";

export type { Finding } from "../findings";

/** Every finding of the definitions, before `allow` is applied. */
export const collectContractFindings = async (
	config: ContractToolConfig,
	root?: string,
): Promise<readonly Finding[]> => {
	const contract = requireContract(config);
	const { serverRules } = readDefinitionExtras(contract);
	const locate = createLocator(root);
	const contexts = listEndpoints(contract).map((endpoint) =>
		createContext(endpoint, config, locate),
	);
	const findings: Finding[] = [];
	for (const context of contexts) {
		findings.push(
			...checkTexts(context),
			...checkBasics(context),
			...checkPagination(context),
			...checkResponseSchemas(context),
		);
		// A schema that is not plain JSON cannot be read by the rules below.
		if (
			!findings.some(
				({ code, endpoint }) =>
					code === "response_not_plain_json" &&
					endpoint === context.endpoint.id,
			)
		) {
			findings.push(...checkSchemas(context), ...checkNames(context));
		}
		findings.push(
			...(await checkExamples(context)),
			...(await checkOpaqueRules(
				context,
				serverRules.get(context.endpoint.id) ?? [],
			)),
		);
	}
	findings.push(...(await checkEvents(config, root)));
	return findings;
};

/**
 * Checks the definitions themselves: routes, texts, examples, response schemas,
 * names, limits, safety, paging, scopes and agent policy.
 *
 * @param root - Folder of the config file. Without it, findings have no file or line.
 */
export const checkContract = async (
	config: ContractToolConfig,
	root?: string,
): Promise<readonly Finding[]> =>
	applyAllow(
		await collectContractFindings(config, root),
		readDefinitionExtras(requireContract(config)).allow,
		// A check of files or generators may still use an entry.
		{ reportUnused: false },
	);

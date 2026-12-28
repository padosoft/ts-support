import type { Contract } from "@padosoft/openapi";

import type { ContractToolConfig } from "./config";
import { toPosix } from "./paths";

/** The API of a config whose `contract` is loaded. */
export const requireContract = ({ contract }: ContractToolConfig): Contract => {
	if (!contract) {
		throw new Error(
			"Expected `contract` in the config. With `api`, load it with loadConfig first.",
		);
	}
	return contract;
};

/** The folder of the endpoint files. */
export const endpointsDirOf = ({ endpointsDir }: ContractToolConfig): string =>
	toPosix(endpointsDir ?? "src/endpoints");

/** The folder of the event files. */
export const eventsDirOf = ({ eventsDir }: ContractToolConfig): string =>
	toPosix(eventsDir ?? "src/events");

/** The folder of the handler files, or `undefined` when there are none. */
export const handlersDirOf = ({
	handlersDir,
}: ContractToolConfig): string | undefined =>
	handlersDir === false ? undefined : toPosix(handlersDir ?? "src/handlers");

/** True when a PHP server or client is made from this API. */
export const hasPhpTarget = ({
	languages,
	outputs,
}: ContractToolConfig): boolean =>
	(languages ?? []).includes("php") ||
	(outputs ?? []).some(({ generator }) => generator.language === "php");

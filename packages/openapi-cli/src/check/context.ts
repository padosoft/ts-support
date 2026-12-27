import type { EndpointDetails } from "@padosoft/openapi";
import { type ModelRequest, toModelRequest } from "@padosoft/openapi/model";

import type { ContractToolConfig } from "../config";
import { createFinding, type Finding, type Severity } from "../findings";
import type { Locate } from "../locate";
import { toFilePath } from "../names";
import type { CheckCode } from "../pages";
import { joinPosix } from "../paths";
import { endpointsDirOf } from "../settings";

/** A problem of one endpoint. */
export interface Problem {
	readonly code: CheckCode;
	readonly fix: string;
	/** Property names to look for in the endpoint file, to give a line. */
	readonly keys?: readonly string[];
	readonly message: string;
	/** Left out for rules that are errors only in a project with conventions. */
	readonly severity?: Severity;
}

/** What every rule reads about one endpoint. */
export interface EndpointContext {
	readonly config: ContractToolConfig;
	readonly endpoint: EndpointDetails;
	/** File of the endpoint, relative to the config file. */
	readonly file: string;
	readonly report: (problem: Problem) => Finding;
	readonly request: ModelRequest;
}

/**
 * The severity of a rule that a project opted into with its conventions.
 * Without conventions it is only a warning.
 */
export const strictSeverity = ({
	conventions,
}: {
	readonly conventions?: unknown;
}): Severity => (conventions ? "error" : "warning");

/** Prepares what the rules read about one endpoint. */
export const createContext = (
	endpoint: EndpointDetails,
	config: ContractToolConfig,
	locate: Locate,
): EndpointContext => {
	const file = joinPosix(
		endpointsDirOf(config),
		`${toFilePath(endpoint.groupIds, endpoint.name)}.endpoint.ts`,
	);
	return {
		config,
		endpoint,
		file,
		report: ({ code, fix, keys, message, severity }) => {
			const place = locate(file, keys);
			return createFinding({
				code,
				endpoint: endpoint.id,
				file: place.file,
				fix,
				line: place.line,
				message,
				severity: severity ?? strictSeverity(endpoint),
			});
		},
		request: toModelRequest(endpoint, config.converters),
	};
};

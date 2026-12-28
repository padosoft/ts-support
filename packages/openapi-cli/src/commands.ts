import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import { listEndpoints } from "@padosoft/openapi";
import { collectEvents } from "@padosoft/openapi/internal";
import { createMockFetch } from "@padosoft/openapi/mock";
import { buildApiModel } from "@padosoft/openapi/model";

import { applyAllow } from "./allow";
import { collectContractFindings } from "./check/check-contract";
import { collectFileFindings } from "./check/check-files";
import type { ContractToolConfig } from "./config";
import { readDefinitionExtras } from "./definitions";
import { readBaseline } from "./diff/baseline";
import type { Change } from "./diff/changes";
import { compareModels } from "./diff/compare-models";
import { createFinding, type Finding, hasErrors } from "./findings";
import { resolveOutputs } from "./generators/resolve-outputs";
import { planOutputs, type WriteResult, writeOutputs } from "./generators/run";
import type { LoadedProject } from "./load";
import { createLocator } from "./locate";
import { toFilePath } from "./names";
import { joinPosix } from "./paths";
import { endpointsDirOf, requireContract } from "./settings";

const DEFAULT_BASELINE = "openapi/baseline.json";

const modelOf = (config: ContractToolConfig) =>
	buildApiModel(requireContract(config), { converters: config.converters });

/** Everything `openapi check` reports. */
export const runCheck = async ({
	config,
	exportName,
	root,
}: LoadedProject): Promise<readonly Finding[]> => {
	const contract = await collectContractFindings(config, root);
	// Generators cannot read an answer that is not plain JSON.
	const broken = contract.some(
		({ code }) => code === "response_not_plain_json",
	);
	return applyAllow(
		[
			...contract,
			...(broken ? [] : await collectFileFindings(config, root, exportName)),
		],
		readDefinitionExtras(requireContract(config)).allow,
		{ reportUnused: !broken },
	);
};

/** What `openapi generate` did. */
export interface GenerateResult extends WriteResult {
	readonly findings: readonly Finding[];
}

/** Writes the outputs, unless a generator reports an error. */
export const runGenerate = async ({
	config,
	exportName,
	root,
}: LoadedProject): Promise<GenerateResult> => {
	const outputs = resolveOutputs(config, root, exportName);
	if (outputs.length === 0) {
		throw new Error("Expected `outputs` or `clientDir` in openapi.config.ts.");
	}
	const planned = await planOutputs(modelOf(config), outputs);
	const findings = applyAllow(
		planned.flatMap((output) => output.findings),
		readDefinitionExtras(requireContract(config)).allow,
		{ reportUnused: false },
	);
	const result = hasErrors(findings)
		? { kept: [], removed: [], skipped: [], written: [] }
		: await writeOutputs(root, planned);
	return { ...result, findings };
};

/** Saves the current model as the released one. */
export const writeBaseline = async ({
	config,
	root,
}: LoadedProject): Promise<string> => {
	const file = config.baseline ?? DEFAULT_BASELINE;
	const target = path.resolve(root, file);
	await mkdir(path.dirname(target), { recursive: true });
	await writeFile(target, `${JSON.stringify(modelOf(config), null, "\t")}\n`);
	return file;
};

/** What `openapi diff` found. */
export interface DiffResult {
	readonly compatible: readonly Change[];
	readonly findings: readonly Finding[];
}

/** Compares the API with its released model. */
export const runDiff = async (
	{ config, root }: LoadedProject,
	against?: string,
	now: Date = new Date(),
): Promise<DiffResult> => {
	const before = await readBaseline(
		root,
		config.baseline ?? DEFAULT_BASELINE,
		against,
	);
	// Through JSON, as the baseline went, so that both sides look alike.
	const after: typeof before = JSON.parse(JSON.stringify(modelOf(config)));
	const changes = compareModels(before, after, { now });
	const locate = createLocator(root);
	const endpoints = new Map(
		listEndpoints(requireContract(config)).map((endpoint) => [
			endpoint.id,
			endpoint,
		]),
	);
	const findings = changes.flatMap(
		({ code, compatibility, endpoint, location, message }) => {
			if (code === "compatible" || compatibility === "compatible") {
				return [];
			}
			const current = endpoint ? endpoints.get(endpoint) : undefined;
			const place = current
				? locate(
						joinPosix(
							endpointsDirOf(config),
							`${toFilePath(current.groupIds, current.name)}.endpoint.ts`,
						),
						[location.split(".").at(-1) ?? location],
					)
				: {};
			return [
				createFinding({
					code,
					endpoint,
					...place,
					fix:
						code === "access_opened"
							? "Ask a person whether anybody may call this without signing in."
							: compatibility === "breaking" && location.startsWith("event ")
								? "Keep the old version as it was, and add the change as a new version next to it."
								: compatibility === "breaking"
									? "Undo the change, or add the new form beside the old one. A break needs a person's yes."
									: "Check that callers can take this change.",
					message: message.includes(location)
						? message
						: `${location}: ${message}`,
					severity: compatibility === "breaking" ? "error" : "warning",
				}),
			];
		},
	);
	return {
		compatible: changes.filter(
			({ compatibility }) => compatibility === "compatible",
		),
		findings,
	};
};

/** One line of `openapi list`. */
export interface ListedEndpoint {
	readonly agent: string;
	readonly deprecated?: string;
	readonly file: string;
	readonly id: string;
	readonly method: string;
	readonly path: string;
	readonly scopes: readonly string[];
	readonly stability: string;
	readonly summary: string;
}

/** The endpoints, optionally only those whose id, path or summary hold a text. */
export const listApi = (
	config: ContractToolConfig,
	search = "",
): readonly ListedEndpoint[] => {
	const wanted = search.toLowerCase();
	return listEndpoints(requireContract(config))
		.filter(({ description, id, path: route, summary }) =>
			`${id} ${route} ${summary} ${description}`.toLowerCase().includes(wanted),
		)
		.map((endpoint) => ({
			id: endpoint.id,
			method: endpoint.method,
			path: endpoint.path,
			summary: endpoint.summary,
			scopes: endpoint.scopes,
			agent: endpoint.agent.expose ? endpoint.agent.effect : "none",
			stability: endpoint.stability,
			...(endpoint.deprecated
				? { deprecated: endpoint.deprecated }
				: undefined),
			file: joinPosix(
				endpointsDirOf(config),
				`${toFilePath(endpoint.groupIds, endpoint.name)}.endpoint.ts`,
			),
		}));
};

/** One event in `openapi list`. */
export interface ListedEvent {
	readonly description: string;
	/** The type on the wire, with the version. */
	readonly type: string;
	/** Whether it is sent over HTTP. */
	readonly webhook: boolean;
}

/** The events, optionally only those whose type or description hold a text. */
export const listEvents = (
	config: ContractToolConfig,
	search = "",
): readonly ListedEvent[] => {
	const { events, webhooks = [] } = requireContract(config).def;
	const wanted = search.toLowerCase();
	const sent = new Set(webhooks.map(({ def }) => def.event.wireType));
	return collectEvents(events, webhooks)
		.filter(({ def, wireType }) =>
			`${wireType} ${def.description}`.toLowerCase().includes(wanted),
		)
		.map(({ def, wireType }) => ({
			description: def.description,
			type: wireType,
			webhook: sent.has(wireType),
		}));
};

/** The handler of the mock server: the examples, under the path of `serverUrl`. */
export const createMockHandler = (
	config: ContractToolConfig,
): ((request: Request) => Promise<Response>) => {
	const url = config.serverUrl ?? "/";
	const basePath = new URL(url, "http://mock").pathname.replace(/\/$/u, "");
	const answer = createMockFetch(requireContract(config), {
		basePath,
		...(config.converters ? { converters: config.converters } : undefined),
	});
	return async (request) => {
		try {
			return await answer(request);
		} catch (error) {
			return Response.json(
				{ detail: error instanceof Error ? error.message : String(error) },
				{ status: 404 },
			);
		}
	};
};

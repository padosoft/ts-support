import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import { listEndpoints } from "@padosoft/openapi";
import { buildApiModel } from "@padosoft/openapi/model";

import { applyAllow } from "../allow";
import type { ContractToolConfig } from "../config";
import { readDefinitionExtras } from "../definitions";
import { createFinding, type Finding } from "../findings";
import { resolveOutputs } from "../generators/resolve-outputs";
import { checkOutputs, planOutputs } from "../generators/run";
import { compareText } from "../json";
import { createLocator } from "../locate";
import { toFilePath } from "../names";
import { joinPosix } from "../paths";
import { endpointsDirOf, handlersDirOf, requireContract } from "../settings";

const listFiles = async (dir: string): Promise<string[]> => {
	const entries = await readdir(dir, { recursive: true }).catch(() => []);
	return entries
		.map((entry) => entry.replaceAll("\\", "/"))
		.filter((entry) => entry.endsWith(".ts"))
		.toSorted(compareText);
};

const checkPlacement = (
	dir: string,
	files: readonly string[],
	expected: ReadonlyMap<string, string>,
	kind: "endpoint" | "handler",
): Finding[] => {
	const suffix = `.${kind}.ts`;
	const found = new Set(files.filter((file) => file.endsWith(suffix)));
	return [
		...[...expected]
			.filter(([file]) => !found.has(file))
			.map(([file, id]) =>
				createFinding({
					code: `missing_${kind}_file`,
					endpoint: id,
					file: joinPosix(dir, file),
					fix: `Move the ${kind === "endpoint" ? "definition" : kind} of this endpoint into that file.`,
					message: `The ${kind} file is missing.`,
					severity: "error",
				}),
			),
		...[...found]
			.filter((file) => !expected.has(file))
			.map((file) =>
				createFinding({
					code: `unknown_${kind}_file`,
					file: joinPosix(dir, file),
					fix: "Add the endpoint to its group, or delete the file.",
					message: `This ${kind} file belongs to no endpoint of the API.`,
					severity: "error",
				}),
			),
	];
};

const checkDefinitions = async (
	root: string,
	dir: string,
	files: readonly string[],
): Promise<Finding[]> => {
	const locate = createLocator(root);
	const findings: Finding[] = [];
	for (const file of files) {
		const source = await readFile(path.join(root, dir, file), "utf-8");
		const count = source.split(/\bdefineEndpoint\(/u).length - 1;
		const allowed = file.endsWith(".endpoint.ts") ? 1 : 0;
		if (count !== allowed) {
			const name = joinPosix(dir, file);
			findings.push(
				createFinding({
					code: "endpoints_per_file",
					...locate(name),
					file: name,
					fix: "Keep one endpoint per file, in a file named `<name>.endpoint.ts`.",
					message: `Expected ${allowed} defineEndpoint calls, found ${count}.`,
					severity: "error",
				}),
			);
		}
	}
	return findings;
};

/** Generated code that is old, and problems of the generators' targets. */
const checkGenerated = async (
	config: ContractToolConfig,
	root: string,
	exportName: string,
): Promise<Finding[]> => {
	const model = buildApiModel(requireContract(config), {
		converters: config.converters,
	});
	const planned = await planOutputs(
		model,
		resolveOutputs(config, root, exportName),
	);
	const findings = [
		...planned.flatMap((output) => output.findings),
		...(await checkOutputs(root, planned)),
	];
	const { clientDir, outputs } = config;
	if (outputs || clientDir === undefined) {
		return findings;
	}
	// In this form the whole folder is generated, so any other file there is old.
	const dir = joinPosix(clientDir, "src/generated");
	const produced = new Set(
		planned.flatMap(({ files }) => files.map((file) => file.path)),
	);
	const reported = new Set(findings.map(({ file }) => file));
	for (const file of await listFiles(path.join(root, dir))) {
		const name = joinPosix(dir, file);
		if (!(produced.has(`src/generated/${file}`) || reported.has(name))) {
			findings.push(
				createFinding({
					code: "stale_generated_file",
					file: name,
					fix: "Run `openapi generate`. If the file stays, the manifest does not record it: delete it.",
					message: "Generated file that the API no longer produces.",
					severity: "error",
				}),
			);
		}
	}
	return findings;
};

/** Every finding of the project's files, before `allow` is applied. */
export const collectFileFindings = async (
	config: ContractToolConfig,
	root: string,
	exportName = "api",
): Promise<readonly Finding[]> => {
	const endpoints = listEndpoints(requireContract(config));
	const findings: Finding[] = [];
	const dirs = [
		["endpoint", endpointsDirOf(config)],
		["handler", handlersDirOf(config)],
	] as const;
	for (const [kind, dir] of dirs) {
		if (dir === undefined) {
			continue;
		}
		const files = await listFiles(path.join(root, dir));
		const expected = new Map(
			endpoints.map(({ groupIds, id, name }) => [
				`${toFilePath(groupIds, name)}.${kind}.ts`,
				id,
			]),
		);
		findings.push(...checkPlacement(dir, files, expected, kind));
		if (kind === "endpoint") {
			findings.push(...(await checkDefinitions(root, dir, files)));
		}
	}
	findings.push(...(await checkGenerated(config, root, exportName)));
	return findings;
};

/** Checks the project: one file per endpoint and handler, in the right place, and fresh generated code. */
export const checkFiles = async (
	config: ContractToolConfig,
	root: string,
): Promise<readonly Finding[]> =>
	applyAllow(
		await collectFileFindings(config, root),
		readDefinitionExtras(requireContract(config)).allow,
		{ reportUnused: false },
	);

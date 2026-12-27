import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import {
	type EventDefinition,
	type JsonSchema,
	listEndpoints,
} from "@padosoft/openapi";
import {
	collectEvents,
	toJsonSchema,
	validateSchema,
} from "@padosoft/openapi/internal";

import type { ContractToolConfig } from "../config";
import { createFinding, type Finding } from "../findings";
import { compareText, toList, toRecord } from "../json";
import { createLocator } from "../locate";
import { joinPosix } from "../paths";
import { eventsDirOf, requireContract } from "../settings";
import { walkSchema } from "../walk-schema";
import { findLeaks } from "./check-examples";
import { CASES } from "./check-names";
import { listFieldNames } from "./check-schemas";
import { type Problem, strictSeverity } from "./context";

const PLACEHOLDER = /\bTODO\b/u;

type Report = (problem: Problem) => Finding;

/** The source of every file of the events folder, by path. */
const readSources = async (
	root: string | undefined,
	dir: string,
): Promise<readonly (readonly [string, string])[]> => {
	if (root === undefined) {
		return [];
	}
	const folder = path.join(root, dir);
	const entries = await readdir(folder, { recursive: true }).catch(() => []);
	const files = entries
		.map((entry) => entry.replaceAll("\\", "/"))
		.filter((entry) => entry.endsWith(".ts"))
		.toSorted(compareText);
	return await Promise.all(
		files.map(
			async (file) =>
				[
					joinPosix(dir, file),
					await readFile(path.join(folder, file), "utf-8"),
				] as const,
		),
	);
};

const checkTexts = (
	{ def }: EventDefinition,
	webhooks: readonly string[],
	data: JsonSchema,
	report: Report,
): Finding[] => {
	const findings: Finding[] = [];
	if (!def.description.trim() || webhooks.some((text) => !text.trim())) {
		findings.push(
			report({
				code: "invalid_description",
				fix: "Say what happened, and when a receiver gets it.",
				keys: ["description"],
				message: "A description is empty.",
				severity: "error",
			}),
		);
	}
	const fields = walkSchema(data).filter(({ path: at }) => {
		const last = at.at(-1);
		return last !== undefined && last !== "[]" && last !== "*";
	});
	const texts = [
		def.description,
		def.source,
		...webhooks,
		...fields.map(({ schema }) => String(schema["description"] ?? "")),
	];
	if (texts.some((text) => PLACEHOLDER.test(text))) {
		findings.push(
			report({
				code: "placeholder_text",
				fix: "Replace the TODO with the real text.",
				keys: ["description", "source"],
				message: "A text still says TODO.",
			}),
		);
	}
	for (const { path: at, schema } of fields) {
		if (!schema["description"]) {
			findings.push(
				report({
					code: "missing_field_description",
					fix: 'Add .describe("...") that says what the field means to the receiver.',
					keys: [at.at(-1) ?? ""],
					message: `The field data.${at.join(".").replaceAll(".[]", "[]")} has no description.`,
					severity: "error",
				}),
			);
		}
	}
	return findings;
};

const checkFields = (
	contract: ReturnType<typeof requireContract>,
	data: JsonSchema,
	report: Report,
): Finding[] => {
	const findings = new Map<string, Finding>();
	const conventions = contract.def.conventions?.def;
	if (conventions) {
		const { fieldCase = "camelCase" } = conventions;
		for (const [name, dotted] of listFieldNames("data", data)) {
			if (!CASES[fieldCase].test(name)) {
				findings.set(
					`case ${dotted}`,
					report({
						code: "field_case",
						fix: `Rename it in ${fieldCase}.`,
						keys: [name],
						message: `The field ${dotted} is not in ${fieldCase}.`,
					}),
				);
			}
		}
	}
	for (const { path: at, schema } of walkSchema(data)) {
		if (toList(schema["enum"]).length > 1 && !schema["x-open-enum"]) {
			const name = `data.${at.join(".")}`;
			findings.set(
				`enum ${name}`,
				report({
					code: "closed_enum_response",
					fix: "Use openEnum([...]) so that a new value does not break receivers.",
					keys: [at.at(-1) ?? "data"],
					message: `The field ${name} is a closed list of values.`,
					severity: "warning",
				}),
			);
		}
	}
	return [...findings.values()];
};

const checkExamples = async (
	{ def }: EventDefinition,
	data: JsonSchema,
	report: Report,
): Promise<Finding[]> => {
	const findings: Finding[] = [];
	const examples = def.examples ?? [];
	if (examples.length === 0) {
		findings.push(
			report({
				code: "missing_example",
				fix: "Add one with defineExample. The docs use it.",
				keys: ["data"],
				message: "It has no example.",
				severity: "error",
			}),
		);
	}
	for (const { def: example } of examples) {
		findings.push(
			...findLeaks(report, `The example "${example.name}"`, example.value),
		);
		const { issues } = await validateSchema(def.data, example.value);
		if (issues) {
			findings.push(
				report({
					code: "invalid_example",
					fix: "Correct the example.",
					keys: ["examples"],
					message: `Example "${example.name}" does not match its schema: ${JSON.stringify(issues)}.`,
					severity: "error",
				}),
			);
		}
	}
	for (const { schema } of walkSchema(data)) {
		const { default: fallback, examples: written } = toRecord(schema);
		findings.push(
			...findLeaks(report, "An example in the schema of data", [
				fallback,
				written,
			]),
		);
	}
	return findings;
};

/**
 * Event files that define nothing the API lists: neither a type of theirs nor,
 * when they name a version, that version of it.
 */
const checkRegistered = (
	sources: readonly (readonly [string, string])[],
	events: readonly EventDefinition[],
): Finding[] =>
	sources
		.filter(([file, source]) => {
			if (!file.endsWith(".event.ts")) {
				return false;
			}
			const version = /\bversion:\s*(\d+)/u.exec(source)?.[1];
			return !events.some(
				({ def }) =>
					source.includes(`"${def.type}"`) &&
					(version === undefined || Number(version) === def.version),
			);
		})
		.map(([file]) =>
			createFinding({
				code: "unknown_event_file",
				file,
				fix: "Add the event to `events` of defineApi, or delete the file.",
				message: `${file} belongs to no event of the API.`,
				severity: "error",
			}),
		);

/** Checks the fields, examples and texts of every event of the API. */
export const checkEvents = async (
	config: ContractToolConfig,
	root?: string,
): Promise<Finding[]> => {
	const contract = requireContract(config);
	const { events, webhooks = [] } = contract.def;
	const sources = await readSources(root, eventsDirOf(config));
	const locate = createLocator(root);
	const endpoints = new Set(listEndpoints(contract).map(({ id }) => id));
	const registered = collectEvents(events, webhooks);
	const findings: Finding[] = checkRegistered(sources, registered);
	for (const event of registered) {
		const { def, wireType } = event;
		const file = sources.find(([, source]) =>
			source.includes(`"${def.type}"`),
		)?.[0];
		const report: Report = ({ code, fix, keys, message, severity }) =>
			createFinding({
				code,
				...(file ? locate(file, keys) : undefined),
				fix,
				message: `Event ${wireType}: ${message}`,
				severity: severity ?? strictSeverity(contract.def),
			});
		let data: JsonSchema;
		try {
			toJsonSchema(def.data, "input", config.converters);
			data = toJsonSchema(def.data, "output", config.converters);
		} catch (error) {
			findings.push(
				report({
					code: "response_not_plain_json",
					fix: "Use only JSON values, without transforms: for a date, a string in ISO format.",
					keys: ["data"],
					message: `The data is not plain JSON: ${error instanceof Error ? error.message : String(error)}.`,
					severity: "error",
				}),
			);
			continue;
		}
		for (const id of def.touches ?? []) {
			if (!endpoints.has(id)) {
				findings.push(
					report({
						code: "unknown_touched_endpoint",
						fix: "Name an endpoint of the API, such as `notes.list`, or remove the entry.",
						keys: ["touches"],
						message: `\`touches\` names "${id}", which is no endpoint.`,
						severity: "error",
					}),
				);
			}
		}
		const sent = webhooks
			.filter((webhook) => webhook.def.event === event)
			.map((webhook) => webhook.def.description);
		findings.push(
			...checkTexts(event, sent, data, report),
			...checkFields(contract, data, report),
			...(await checkExamples(event, data, report)),
		);
	}
	return [...new Map(findings.map((found) => [found.message, found])).values()];
};

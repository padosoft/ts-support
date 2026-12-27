import type { ApiModel } from "@padosoft/openapi/model";

import { createFinding, type Finding } from "../../findings";
import { isRecord } from "../../json";
import { joinPosix } from "../../paths";
import type { GeneratedFile } from "../types";
import { buildAnswers } from "./answers";
import { writeApi, writeManifest, writeRoutes } from "./api-files";
import { createClasses, type Report } from "./classes";
import { type BuiltEndpoint, type Context, classOf } from "./context";
import { writeEndpoint } from "./endpoint-class";
import { buildErrors } from "./errors";
import { buildEvents } from "./events";
import { writeHandler } from "./handler-class";
import { placeEndpoints } from "./layout";
import { createNameSet, identifier, kebab, studly } from "./names";
import type { LaravelServerOptions } from "./options";
import { PHP_HEADER } from "./php";
import { createRegistry } from "./registry";
import { writeReply } from "./reply-class";
import { buildRequest } from "./requests";
import { writeScaffolds } from "./scaffolds";
import { createSchemaFiles } from "./schema-files";
import { checkSubjects } from "./subjects";
import { checkUnsupported } from "./unsupported";

/** Everything the generator writes, and what it cannot write well. */
export interface Built {
	readonly files: readonly GeneratedFile[];
	readonly findings: readonly Finding[];
}

/** PHP and JSON files of an earlier run, known without the CLI's manifest. */
const replacesFor = (
	path: string,
	schemaBase: string,
): ((current: string) => boolean) => {
	if (path.endsWith(".php")) {
		return (current) => current.includes(PHP_HEADER);
	}
	return (current) => {
		try {
			const parsed: unknown = JSON.parse(current);
			if (!isRecord(parsed)) {
				return false;
			}
			return path.endsWith("manifest.json")
				? typeof parsed["modelVersion"] === "number" &&
						Array.isArray(parsed["files"])
				: String(parsed["$id"]).startsWith(schemaBase);
		} catch {
			return false;
		}
	};
};

const apiName = (title: string): string => {
	const name = identifier(studly(title), "");
	return name.toLowerCase().endsWith("api") ? name : `${name}Api`;
};

export const build = (
	model: ApiModel,
	options: LaravelServerOptions,
): Built => {
	const findings = new Map<string, Finding>();
	const report: Report = (code, message, fix, about = {}) => {
		const { endpoint, severity = "error" } = about;
		findings.set(
			`${code} ${message}`,
			createFinding({ code, endpoint, fix, message, severity }),
		);
	};
	const root = options.namespace;
	const shared = `${root}\\Schemas`;
	const name = options.apiClass ?? apiName(model.info.title);
	const schemaBase =
		options.schemaBase ??
		`https://openapi.invalid/${kebab(model.info.title) || "api"}/`;
	const registry = createRegistry(report);
	const context: Context = {
		api: `${root}\\${name}`,
		classes: createClasses(registry, shared, report),
		model,
		options,
		registry,
		report,
		schemas: createSchemaFiles(registry, schemaBase, report),
	};
	const placed = placeEndpoints(model, options, report);
	checkUnsupported(placed, report);
	checkSubjects(placed, options, report);

	// Answers come first, so that their schemas get the plain names.
	const answered = placed.map((found) => {
		const namespace = [root, ...found.folders, found.name].join("\\");
		return {
			answers: buildAnswers(context, found, namespace),
			namespace,
			placed: found,
		};
	});
	let proposal: string | undefined;
	if (
		model.agentApproval &&
		placed.some(
			({ endpoint }) =>
				endpoint.agent.expose && endpoint.agent.effect !== "read",
		)
	) {
		proposal = context.schemas.use(
			registry.add(model.agentApproval.schema, "output", "Proposal"),
			"Proposal.json",
		);
	}
	const errors = buildErrors(context, placed, root);
	const endpoints = answered.map((found): BuiltEndpoint => {
		const request = buildRequest(context, found.placed, found.namespace);
		return {
			...found,
			bodyRequired: request.bodyRequired,
			errors: errors.of(found.placed.endpoint),
			input: request.input,
			requestSchemas: request.schemas,
		};
	});

	// Events come last, so that endpoints get the plain names of shared schemas.
	const events = buildEvents(context, model, root, schemaBase);

	const generated = new Map<string, string>();
	const paths = createNameSet();
	const add = (path: string, content: string): void => {
		if (paths.has(path)) {
			report(
				"name_clash",
				`Two files are called ${path}, or differ only in case.`,
				"Rename one of the groups, endpoints or schemas that give this name.",
			);
			return;
		}
		paths.take(path);
		generated.set(path, content);
	};
	const addClass = (full: string, content: string): void =>
		add(`${full.slice(root.length + 1).replaceAll("\\", "/")}.php`, content);

	for (const built of endpoints) {
		context.classes.dataClass(
			built.namespace,
			`${built.placed.name}Input`,
			built.input,
		);
		addClass(classOf(built, "Handler"), writeHandler(built));
		addClass(classOf(built, "Reply"), writeReply(context, built));
		addClass(
			classOf(built, "Endpoint"),
			writeEndpoint(context, built, proposal),
		);
	}
	for (const [full, content] of [
		...context.classes.files(),
		...errors.files,
		...events.classes,
	]) {
		addClass(full, content);
	}
	add(`${name}.php`, writeApi(root, name, model, schemaBase, endpoints));
	for (const [path, content] of writeRoutes(root, endpoints)) {
		add(path, content);
	}
	for (const [file, content] of context.schemas.contents()) {
		add(`json-schemas/${file}`, content);
	}
	for (const [path, content] of events.schemas) {
		add(path, content);
	}
	add(
		"manifest.json",
		writeManifest(model.modelVersion, [...generated.keys()]),
	);

	const folder = options.generatedDir;
	const files: GeneratedFile[] = [...generated]
		.toSorted(([left], [right]) => (left < right ? -1 : 1))
		.map(([path, content]) => ({
			content,
			ownership: "generated",
			path: folder ? joinPosix(folder, path) : path,
			replaces: replacesFor(path, schemaBase),
		}));
	if (options.handlers) {
		const scaffolds = writeScaffolds(options.handlers, endpoints);
		const inside = `${(folder ?? "").toLowerCase()}/`;
		const taken = new Set(files.map(({ path }) => path.toLowerCase()));
		for (const scaffold of scaffolds) {
			const path = scaffold.path.toLowerCase();
			if (taken.has(path) || (folder && path.startsWith(inside))) {
				report(
					"name_clash",
					`The scaffold ${scaffold.path} would lie in the generated folder.`,
					"Give `handlers.dir` a folder of the application.",
				);
				continue;
			}
			taken.add(path);
			files.push(scaffold);
		}
	}

	return { files, findings: [...findings.values()] };
};

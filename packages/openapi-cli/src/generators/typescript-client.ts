import type { ApiModel } from "@padosoft/openapi/model";

import { createFinding, type Finding, type Severity } from "../findings";
import {
	toClientFile,
	writeGroupClient,
	writeRootClient,
} from "../generate/client-class";
import { buildGroupTree, flattenGroups } from "../generate/group-tree";
import { writeInvalidation } from "../generate/invalidate";
import {
	listQueryable,
	toQueriesFile,
	writeGroupQueries,
} from "../generate/queries";
import type { ClientTarget } from "../generate/target";
import { isIdentifier } from "../generate/text";
import { markOwn } from "./mark";
import { optionsSchema } from "./options-schema";
import {
	createOutput,
	type GeneratedFile,
	type Generator,
	type Output,
} from "./types";

/** Options of the TypeScript client. */
export interface TypescriptClientOptions {
	/** Class name of the client, for example `NotesClient`. */
	readonly clientName: string;
	/** Left out, it is found from the `api` file of the config. */
	readonly contractImport?: ClientTarget["contractImport"];
}

/**
 * Names the client cannot be written with: not identifiers, or two things that
 * would become one class or file. `defineApi` refuses ids given twice.
 */
const checkShape = (model: ApiModel): Finding[] => {
	const report = (code: string, message: string): Finding =>
		createFinding({
			code,
			fix: "Give the endpoint or group another name.",
			message,
			severity: "error",
		});
	const groups = flattenGroups(buildGroupTree(model));
	const files = new Map<string, string>();
	return groups.flatMap(({ children, endpoints, ids }) => {
		const id = ids.join(".");
		const members = [
			...children.map((child) => child.ids.at(-1) ?? ""),
			...endpoints.map(({ name }) => name),
		];
		const other = files.get(toClientFile(ids));
		files.set(toClientFile(ids), id);
		return [
			...members
				.concat(ids)
				.filter((name) => !isIdentifier(name))
				.map((name) =>
					report(
						"reserved_name",
						`"${name}" in "${id}" is not a name TypeScript can write.`,
					),
				),
			...(other === undefined
				? []
				: [
						report(
							"name_clash",
							`The groups "${other}" and "${id}" get the same class and file.`,
						),
					]),
		];
	});
};

const checkNames = ({ conventions, endpoints }: ApiModel): Finding[] => {
	const severity: Severity = conventions ? "error" : "warning";
	const report = (endpoint: string, message: string): Finding =>
		createFinding({
			code: "reserved_name",
			endpoint,
			fix: "Give the endpoint or group another name.",
			message,
			severity,
		});
	return endpoints.flatMap(({ groupIds, id, name }) => {
		if (name === "constructor") {
			return [
				report(id, 'The client class cannot have a method "constructor".'),
			];
		}
		if (name === "all") {
			return [report(id, 'The queries of a group already use the name "all".')];
		}
		const [root] = groupIds;
		return root === "use" || root === "eject"
			? [report(id, `The client already has a method "${root}".`)]
			: [];
	});
};

/** Definitions that are valid, but that the client has no way to call. */
const checkFeatures = ({ conventions, endpoints }: ApiModel): Finding[] => {
	const report = (
		endpoint: string,
		severity: Severity,
		message: string,
		fix: string,
	): Finding =>
		createFinding({
			code: "unsupported_by_client",
			endpoint,
			fix,
			message,
			severity,
		});
	return endpoints.flatMap(
		({ concurrency, id, method, pagination, stream }) => {
			if (stream && (method !== "GET" || concurrency)) {
				return [
					report(
						id,
						"error",
						"The client reads a stream only with GET and without `concurrency`.",
						"Make the stream a plain GET, and change data with another endpoint.",
					),
				];
			}
			return concurrency && (method === "GET" || pagination)
				? [
						report(
							id,
							conventions ? "error" : "warning",
							"A read with `concurrency` gets no query options: a query has no ETag to send.",
							"Remove `concurrency` from the read. Put it on the endpoint that changes the data.",
						),
					]
				: [];
		},
	);
};

/** Writes the typed client and the TanStack Query options into `src/generated`. */
export const typescriptClientGenerator: Generator<TypescriptClientOptions> =
	markOwn("typescriptClient", {
		check: (model) => [
			...checkShape(model),
			...checkNames(model),
			...checkFeatures(model),
		],
		generate: (model, { clientName, contractImport }) => {
			if (!contractImport) {
				throw new Error(
					"Expected `contractImport` for the TypeScript client, or `api` in the config.",
				);
			}
			if (!isIdentifier(clientName)) {
				throw new Error(`Expected a class name, found "${clientName}".`);
			}
			// Nothing is written for names that would not compile: `check` says why.
			if (checkShape(model).length > 0) {
				return [];
			}
			const target: ClientTarget = { clientName, contractImport };
			const tree = buildGroupTree(model);
			const files: GeneratedFile[] = [];
			const add = (name: string, content: string): void => {
				files.push({
					content,
					ownership: "generated",
					path: `src/generated/${name}.ts`,
				});
			};
			add("api-client", writeRootClient(tree, target, model));
			for (const group of flattenGroups(tree)) {
				add(toClientFile(group.ids), writeGroupClient(group, target, model));
				if (listQueryable(group.endpoints).length > 0) {
					add(toQueriesFile(group.ids), writeGroupQueries(group, target));
				}
			}
			const invalidation = writeInvalidation(model);
			if (invalidation) {
				add("invalidate-for", invalidation);
			}
			return files;
		},
		language: "typescript",
		name: "typescriptClient",
		optionsSchema: optionsSchema(["clientName"]),
	});

/** An entry of `outputs` for the TypeScript client, written into `dir/src/generated`. */
export const typescriptClient = ({
	contractImport,
	dir,
	name,
}: {
	readonly contractImport?: ClientTarget["contractImport"];
	readonly dir: string;
	readonly name: string;
}): Output =>
	createOutput(
		typescriptClientGenerator,
		{ clientName: name, ...(contractImport ? { contractImport } : undefined) },
		{ dir },
	);

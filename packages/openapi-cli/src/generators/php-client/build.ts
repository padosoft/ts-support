import type { ApiModel, ModelEndpoint } from "@padosoft/openapi/model";

import { createFinding, type Finding } from "../../findings";
import { isRecord, toRecord } from "../../json";
import { createClasses, type Report } from "../laravel-server/classes";
import { buildErrors } from "../laravel-server/errors";
import { type PlacedEndpoint, placeEndpoints } from "../laravel-server/layout";
import {
	createNameSet,
	identifier,
	lowerFirst,
	studly,
} from "../laravel-server/names";
import { createImports, PHP_HEADER, phpClass } from "../laravel-server/php";
import { createRegistry } from "../laravel-server/registry";
import { handlerResponses } from "../laravel-server/responses";
import type { GeneratedFile } from "../types";
import { RUNTIME } from "./decode";
import { writeClientError } from "./errors";
import {
	type ClientMethod,
	methodName,
	type Part,
	writeMethod,
} from "./method";
import type { PhpClientOptions } from "./options";

export interface Built {
	readonly files: readonly GeneratedFile[];
	readonly findings: readonly Finding[];
}

const clientName = (title: string): string => {
	const name = identifier(studly(title), "Api");
	return name.toLowerCase().endsWith("client") ? name : `${name}Client`;
};

/** Why the client cannot call an endpoint, so that it gets no method. */
const unsupported = (endpoint: ModelEndpoint): string | undefined => {
	const { request, responses, stream } = endpoint;
	if (stream) {
		return "the PHP client reads no streams";
	}
	if (
		request.body?.kind === "binary" ||
		responses.some(({ body }) => body?.kind === "binary")
	) {
		return "the PHP client sends and reads no files";
	}
	if (request.cookies) {
		return "the PHP client sends no cookies";
	}
	const properties = toRecord(toRecord(request.query?.schema)["properties"]);
	if (
		Object.values(properties).some(
			(property) => isRecord(property) && property["type"] === "object",
		)
	) {
		return "the PHP client writes no objects in the query";
	}
	return undefined;
};

/** One group of the client: its class, its groups and its endpoints. */
interface Group {
	readonly children: Map<string, Group>;
	readonly folders: readonly string[];
	readonly methods: ClientMethod[];
}

export const build = (model: ApiModel, options: PhpClientOptions): Built => {
	const findings = new Map<string, Finding>();
	const report: Report = (code, message, fix, about = {}) => {
		const { endpoint, severity = "error" } = about;
		findings.set(
			`${code} ${message}`,
			createFinding({ code, endpoint, fix, message, severity }),
		);
	};
	const root = options.namespace;
	const registry = createRegistry(report);
	const classes = createClasses(registry, `${root}\\Schemas`, report);
	const context = { classes, registry, report };

	const placed: PlacedEndpoint[] = [];
	for (const found of placeEndpoints(model, options, report)) {
		const { id, pagination } = found.endpoint;
		const reason = unsupported(found.endpoint);
		if (reason) {
			report(
				"unsupported_by_php",
				`${id}: ${reason}, so it has no method.`,
				"Call it in another way, or leave it out of the API of this client.",
				{ endpoint: id, severity: "warning" },
			);
			continue;
		}
		if (
			pagination &&
			!("style" in pagination && pagination.style === "cursor")
		) {
			report(
				"unsupported_by_php",
				`${id}: the PHP client walks cursor pages only.`,
				"Use cursor pages, or ask for each page yourself.",
				{ endpoint: id, severity: "warning" },
			);
		}
		placed.push(found);
	}

	const namespaceOf = ({ folders, name }: PlacedEndpoint): string =>
		[root, ...folders, name].join("\\");
	// Answers come first, so that their schemas get the plain names.
	const answered = placed.map((found) => {
		const namespace = namespaceOf(found);
		const responses = handlerResponses(found, model);
		const inline = responses.filter(({ body }) => body?.kind === "json").length;
		const typeOf = (
			schema: unknown,
			name: string,
			side: "request" | "response",
		) =>
			classes.typeOf(
				registry.add(schema, side === "request" ? "input" : "output", name),
				{ name, namespace, side },
			);
		const { operation } = found.endpoint;
		return {
			operation: operation
				? typeOf(operation.result, `${found.name}Result`, "response")
				: undefined,
			successes: operation
				? []
				: responses.map(({ body, status }) => ({
						status,
						...(body?.kind === "json"
							? {
									type: typeOf(
										body.schema,
										`${found.name}Response${inline > 1 ? status : ""}`,
										"response",
									),
								}
							: undefined),
					})),
			typeOf,
		};
	});
	const errors = buildErrors(context, placed, root, writeClientError);

	const tree: Group = { children: new Map(), folders: [], methods: [] };
	for (const [index, found] of placed.entries()) {
		const answer = answered[index];
		if (!answer) {
			continue;
		}
		const { endpoint, name } = found;
		const input: Partial<
			Record<"body" | "headers" | "params" | "query", Part>
		> = {};
		const { body, headers, params, query } = endpoint.request;
		for (const [part, schema] of [
			["params", params],
			["query", query?.schema],
			["headers", headers],
			["body", body?.kind === "json" ? body.schema : undefined],
		] as const) {
			if (schema === undefined) {
				continue;
			}
			const type = answer.typeOf(schema, `${name}${studly(part)}`, "request");
			const fields = classes.fieldsOf(type.native);
			input[part] = {
				required:
					part === "body"
						? body?.kind === "json" && body.required
						: (fields?.some(({ optional }) => !optional) ?? true),
				type,
			};
		}
		let group = tree;
		for (const folder of found.folders) {
			const child = group.children.get(folder) ?? {
				children: new Map(),
				folders: [...group.folders, folder],
				methods: [],
			};
			group.children.set(folder, child);
			group = child;
		}
		group.methods.push({
			approval:
				model.agentApproval !== undefined &&
				endpoint.approval !== undefined &&
				endpoint.agent.expose &&
				endpoint.agent.effect !== "read",
			errors: errors.of(endpoint),
			input,
			operation: answer.operation,
			placed: found,
			successes: answer.successes,
		});
	}

	const generated = new Map<string, string>();
	const paths = createNameSet();
	const add = (full: string, content: string): void => {
		const path = `${full.slice(root.length + 1).replaceAll("\\", "/")}.php`;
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

	const writeGroup = (group: Group, name: string): string => {
		const namespace = [root, ...group.folders].join("\\");
		const imports = createImports(namespace, name);
		const connection = imports.use(`${RUNTIME}\\Connection`);
		const properties: string[] = [];
		const created: string[] = [];
		const taken = createNameSet(["connection"]);
		for (const [folder, child] of group.children) {
			const childName = `${folder}Api`;
			const full = writeGroup(child, childName);
			const property = taken.take(lowerFirst(folder));
			const short = imports.use(full);
			properties.push(`    public ${short} $${property};\n\n`);
			created.push(`        $this->${property} = new ${short}($connection);\n`);
		}
		const names = createNameSet(["__construct"]);
		const methods = group.methods.map((built) => {
			const wanted = methodName(built.placed.endpoint);
			if (names.has(wanted)) {
				report(
					"name_clash",
					`Two endpoints of one group become the method ${wanted} in PHP.`,
					"Rename one of the two endpoints.",
					{ endpoint: built.placed.endpoint.id },
				);
			}
			return writeMethod(built, names.take(wanted), classes, imports);
		});
		const keeps = methods.length > 0 ? "private " : "";
		const constructor =
			created.length === 0
				? `    public function __construct(${keeps}${connection} $connection) {}\n`
				: `    public function __construct(${keeps}${connection} $connection)
    {
${created.join("")}    }
`;
		const full = `${namespace}\\${name}`;
		add(
			full,
			phpClass(
				namespace,
				imports,
				`final readonly class ${name}
{
${properties.join("")}${[constructor, ...methods].join("\n")}}
`,
			),
		);
		return full;
	};
	writeGroup(tree, options.clientName ?? clientName(model.info.title));
	for (const [full, content] of [...classes.files(), ...errors.files]) {
		add(full, content);
	}

	return {
		files: [...generated]
			.toSorted(([left], [right]) => (left < right ? -1 : 1))
			.map(([path, content]) => ({
				content,
				ownership: "generated",
				path,
				replaces: (current: string) => current.includes(PHP_HEADER),
			})),
		findings: [...findings.values()],
	};
};

import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { type AnySchema, defineEvent } from "@padosoft/openapi";

import type { ContractToolConfig } from "./config";
import { toKebabCase, toPascalCase } from "./names";
import { joinPosix } from "./paths";
import { endpointsDirOf, eventsDirOf, handlersDirOf } from "./settings";

const NAME = /^[a-z][A-Za-z0-9]*$/u;

const assertName = (name: string): void => {
	if (!NAME.test(name)) {
		throw new Error(`Expected a camelCase name, found "${name}".`);
	}
};

const writeNew = async (file: string, content: string): Promise<string> => {
	await mkdir(path.dirname(file), { recursive: true });
	await writeFile(file, content, { flag: "wx" });
	return file;
};

/**
 * Adds a line after the anchor and an import on top.
 *
 * @returns False when the file or the anchor is not there.
 */
const insertAfter = async (
	file: string,
	anchor: string,
	line: string,
	importLine: string,
): Promise<boolean> => {
	const source = await readFile(file, "utf-8").catch(() => "");
	if (!source.includes(anchor)) {
		return false;
	}
	await writeFile(
		file,
		`${importLine}\n${source.replace(anchor, () => `${anchor}\n${line}`)}`,
	);
	return true;
};

const insertOrFail = async (
	file: string,
	anchor: string,
	line: string,
	importLine: string,
): Promise<void> => {
	if (!(await insertAfter(file, anchor, line, importLine))) {
		throw new Error(
			`Expected "${anchor}" in ${file}. Add the line by hand: ${line.trim()}`,
		);
	}
};

const importPath = (from: string, to: string): string => {
	const relative = joinPosix(path.relative(from, to)).replace(/\.ts$/u, "");
	return relative.startsWith(".") ? relative : `./${relative}`;
};

/** What `openapi new` created. */
export interface CreatedFiles {
	readonly files: readonly string[];
	/** What is left to do by hand. */
	readonly next: readonly string[];
}

/** Creates the files of a new group, and adds it to the API and the handlers when it can. */
export const addGroup = async (
	config: ContractToolConfig,
	root: string,
	group: string,
): Promise<CreatedFiles> => {
	assertName(group);
	const folder = toKebabCase(group);
	const endpointsDir = path.join(root, endpointsDirOf(config));
	const index = path.join(endpointsDir, folder, "index.ts");
	const files = [
		await writeNew(
			index,
			`import { defineEndpointGroup } from "@padosoft/openapi";

export const ${group}Endpoints = defineEndpointGroup({
	description: "TODO",
	endpoints: {
	},
	id: "${group}",
	path: "/${folder}",
	title: "TODO",
});
`,
		),
	];
	const next: string[] = [];
	const apiFile = config.api ? path.resolve(root, config.api) : undefined;
	const added =
		apiFile !== undefined &&
		(await insertAfter(
			apiFile,
			"groups: [",
			`		${group}Endpoints,`,
			`import { ${group}Endpoints } from "${importPath(path.dirname(apiFile), path.dirname(index))}";`,
		));
	if (!added) {
		next.push(`Add ${group}Endpoints to the groups of defineApi.`);
	}
	const handlersDir = handlersDirOf(config);
	if (handlersDir !== undefined) {
		const handlers = path.join(root, handlersDir);
		files.push(
			await writeNew(
				path.join(handlers, folder, "index.ts"),
				`export const ${group}Handlers = [
] as const;
`,
			),
		);
		const registered = await insertAfter(
			path.join(handlers, "index.ts"),
			"export const handlers = [",
			`	...${group}Handlers,`,
			`import { ${group}Handlers } from "./${folder}";`,
		);
		if (!registered) {
			next.push(`Add ...${group}Handlers to the server.`);
		}
	}
	return { files, next };
};

/** {@link addGroup} with only the created files. */
export const createGroup = async (
	config: ContractToolConfig,
	root: string,
	group: string,
): Promise<readonly string[]> => (await addGroup(config, root, group)).files;

/** Creates the definition, the handler and the test of a new endpoint, and adds the first two to their group. */
export const createEndpoint = async (
	config: ContractToolConfig,
	root: string,
	group: string,
	name: string,
): Promise<readonly string[]> => {
	assertName(group);
	assertName(name);
	const folder = toKebabCase(group);
	const file = toKebabCase(name);
	const constant = `${name}${toPascalCase(group)}`;
	const endpointsDir = path.join(root, endpointsDirOf(config), folder);
	const endpoint = await writeNew(
		path.join(endpointsDir, `${file}.endpoint.ts`),
		`import { defineEndpoint, defineResponse } from "@padosoft/openapi";

export const ${constant} = defineEndpoint({
	agent: { expose: false },
	description: "TODO",
	method: "GET",
	path: "/${file}",
	responses: { 204: defineResponse({ description: "TODO" }) },
	summary: "TODO",
});
`,
	);
	const files = [endpoint];
	await insertOrFail(
		path.join(endpointsDir, "index.ts"),
		"endpoints: {",
		`		${name}: ${constant},`,
		`import { ${constant} } from "./${file}.endpoint";`,
	);
	const handlersDir = handlersDirOf(config);
	if (handlersDir !== undefined) {
		const handlers = path.join(root, handlersDir, folder);
		const implementer = config.implementerImport ?? {
			module: importPath(handlers, path.join(root, "src/implementer")),
			name: "api",
		};
		files.push(
			await writeNew(
				path.join(handlers, `${file}.handler.ts`),
				`import { ${implementer.name} } from "${implementer.module}";

export const ${constant}Handler = ${implementer.name}.handler("${group}.${name}", ({ reply }) => reply(204));
`,
			),
		);
		await insertOrFail(
			path.join(handlers, "index.ts"),
			"Handlers = [",
			`	${constant}Handler,`,
			`import { ${constant}Handler } from "./${file}.handler";`,
		);
	}
	if (config.testFile) {
		const test = config.testFile({ file, folder, group, name });
		files.push(await writeNew(path.join(root, test.path), test.content));
	}
	return files;
};

/**
 * Creates the definition of a new event, and adds it to `events` of the API
 * when it can.
 *
 * @param name - Name of the constant in camelCase, such as `noteSaved`.
 * @param type - Reverse DNS name without the version, such as `com.example.note.saved`.
 * @throws {Error} When the name or the type is not well formed, or the file exists.
 */
export const addEvent = async (
	config: ContractToolConfig,
	root: string,
	name: string,
	type: string,
): Promise<CreatedFiles> => {
	assertName(name);
	// The type goes into the source file, so it is checked before.
	defineEvent({
		// SAFETY: defineEvent reads only the type, the version and the source here.
		data: undefined as unknown as AnySchema,
		description: name,
		source: "urn:example",
		type,
		version: 1,
	});
	const file = path.join(
		root,
		eventsDirOf(config),
		`${toKebabCase(name)}.event.ts`,
	);
	const created = await writeNew(
		file,
		`import { defineEvent } from "@padosoft/openapi";
import { z } from "zod";

export const ${name} = defineEvent({
	data: z.object({
		id: z.string().describe("TODO"),
	}),
	description: "TODO",
	source: "urn:TODO",
	type: "${type}",
	version: 1,
});
`,
	);
	const apiFile = config.api ? path.resolve(root, config.api) : undefined;
	const importLine = apiFile
		? `import { ${name} } from "${importPath(path.dirname(apiFile), file)}";`
		: "";
	const added =
		apiFile !== undefined &&
		((await insertAfter(apiFile, "events: [", `		${name},`, importLine)) ||
			(await insertAfter(
				apiFile,
				"defineApi({",
				`	events: [${name}],`,
				importLine,
			)));
	return {
		files: [created],
		next: added ? [] : [`Add ${name} to \`events\` of defineApi.`],
	};
};

import { access, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import type { NameCase } from "@padosoft/openapi";

/** The answers `openapi init` needs. */
export interface InitOptions {
	readonly fieldCase: NameCase;
	/** `typescript`, `php` or both. */
	readonly languages: readonly string[];
	/** Name of the API, such as `Notes`. */
	readonly name: string;
	readonly server: "fetch" | "hono";
}

const toTitle = (name: string): string => {
	const words = name.split(/[^A-Za-z0-9]+/u).filter(Boolean);
	return words
		.map((word) => `${word.charAt(0).toUpperCase()}${word.slice(1)}`)
		.join("");
};

const SERVERS = {
	fetch: `export default { fetch: (request: Request) => server.fetch(request) };
`,
	hono: `const app = new Hono();
mountOnHono(app, server);

export default app;
`,
} as const;

const files = ({
	fieldCase,
	languages,
	name,
	server,
}: InitOptions): Readonly<Record<string, string>> => {
	const title = toTitle(name);
	const outputs = languages.includes("typescript")
		? `		typescriptClient({ dir: "client", name: "${title}Client" }),
		document({ file: "docs/openapi.json" }),
		agentGuide({ file: "AGENTS.md" }),`
		: `		document({ file: "docs/openapi.json" }),
		agentGuide({ file: "AGENTS.md" }),`;
	const imports = languages.includes("typescript")
		? "agentGuide,\n	defineConfig,\n	document,\n	typescriptClient,"
		: "agentGuide,\n	defineConfig,\n	document,";
	return {
		"openapi.config.ts": `import {
	${imports}
} from "@padosoft/openapi-cli";

export default defineConfig({
	api: "./src/api.ts",
	baseline: "openapi/baseline.json",
	languages: [${languages.map((language) => `"${language}"`).join(", ")}],
	outputs: [
${outputs}
	],
	serverUrl: "/api/v1",
	testFile: ({ file, folder, group, name }) => ({
		content: \`import { test } from "bun:test";

test.todo("\${group}.\${name}");
\`,
		path: \`tests/\${folder}/\${file}.test.ts\`,
	}),
});
`,
		"src/api.ts": `import { defineApi, defineConventions } from "@padosoft/openapi";
import { statusEndpoints } from "./endpoints/status";

export const conventions = defineConventions({
	codeCase: "${fieldCase}",
	fieldCase: "${fieldCase}",
	scopes: "required",
	unknownFields: "reject",
});

export const api = defineApi({
	conventions,
	description: "The ${title} API.",
	groups: [
		statusEndpoints,
	],
	// Every permission and what it allows, such as "notes:read": "See notes".
	scopes: {},
	title: "${title}",
	version: "1.0.0",
});
`,
		"src/endpoints/status/index.ts": `import { defineEndpointGroup } from "@padosoft/openapi";
import { getStatus } from "./get.endpoint";

export const statusEndpoints = defineEndpointGroup({
	description: "Whether the service works.",
	endpoints: {
		get: getStatus,
	},
	id: "status",
	path: "/status",
	title: "Status",
});
`,
		"src/endpoints/status/get.endpoint.ts": `import {
	defineEndpoint,
	defineExample,
	defineResponse,
} from "@padosoft/openapi";
import { z } from "zod";

const statusSchema = z.object({
	status: z.literal("ok").meta({ description: "Always ok when it answers." }),
});

export const getStatus = defineEndpoint({
	// Anybody may call it. Leave this out, and name \`scopes\`, on other endpoints.
	access: "public",
	agent: { effect: "read", expose: true },
	description: "Says that the service works. Use it to test the connection.",
	method: "GET",
	path: "/",
	responses: {
		200: defineResponse({
			body: statusSchema,
			description: "The service works.",
			examples: [
				defineExample(statusSchema, {
					name: "Working",
					value: { status: "ok" },
				}),
			],
		}),
	},
	summary: "Check the service",
});
`,
		"src/implementer.ts": `import { createImplementer } from "@padosoft/openapi/server";
import { api as contract } from "./api";

/** What every handler receives. */
export type Context = Record<never, never>;

export const api = createImplementer<Context>()(contract);
`,
		"src/handlers/index.ts": `import { statusHandlers } from "./status";

export const handlers = [
	...statusHandlers,
] as const;
`,
		"src/handlers/status/index.ts": `import { getStatusHandler } from "./get.handler";

export const statusHandlers = [
	getStatusHandler,
] as const;
`,
		"src/handlers/status/get.handler.ts": `import { api } from "../../implementer";

export const getStatusHandler = api.handler("status.get", ({ reply }) =>
	reply(200, { status: "ok" }),
);
`,
		"src/server.ts": `import { type Actor, implement } from "@padosoft/openapi/server";
${server === "hono" ? `import { mountOnHono } from "@padosoft/openapi/server/hono";\nimport { Hono } from "hono";\n` : ""}import { api } from "./api";
import { handlers } from "./handlers";

/**
 * WHO IS CALLING. Check the credentials of the request here, and return the
 * caller with the scopes they hold. While this returns \`undefined\` nobody is
 * signed in, so every endpoint without \`access: "public"\` answers 401.
 */
const resolveActor = (_call: {
	readonly request: Request;
}): Actor | undefined => undefined;

export const server = implement(api, handlers, {
	createContext: () => ({}),
	onError: (error) => {
		console.error(error);
	},
	resolveActor,
});

${SERVERS[server]}`,
	};
};

/**
 * Writes the config and a first endpoint.
 *
 * @returns The created files, relative to `root`.
 * @throws {Error} When one of the files exists already. Nothing is written then.
 */
export const initProject = async (
	root: string,
	options: InitOptions,
): Promise<readonly string[]> => {
	const planned = Object.entries(files(options));
	for (const [file] of planned) {
		const exists = await access(path.join(root, file)).then(
			() => true,
			() => false,
		);
		if (exists) {
			throw new Error(`${file} exists already. Nothing was written.`);
		}
	}
	for (const [file, content] of planned) {
		const target = path.join(root, file);
		await mkdir(path.dirname(target), { recursive: true });
		await writeFile(target, content, { flag: "wx" });
	}
	return planned.map(([file]) => file);
};

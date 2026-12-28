#!/usr/bin/env bun
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";

import {
	createMockHandler,
	listApi,
	listEvents,
	runCheck,
	runDiff,
	runGenerate,
	writeBaseline,
} from "./commands";
import { formatFindings, hasErrors } from "./findings";
import { type InitOptions, initProject } from "./init";
import { isRecord } from "./json";
import { loadConfig } from "./load";
import { PAGES } from "./pages";
import { joinPosix } from "./paths";
import { addEvent, addGroup, createEndpoint } from "./scaffold";

const USAGE = `Usage:
  openapi init [--name <name>] [--case camelCase|snake_case] [--server hono|fetch] [--languages typescript,php]
  openapi new group <group>
  openapi new endpoint <group> <name>
  openapi new event <name> <type>
  openapi generate
  openapi check
  openapi diff [--against <git ref or file>]
  openapi diff --write-baseline
  openapi explain <code>
  openapi list [text]
  openapi mock [--port <port>] [--host <host>]
Every command takes --json. Exit codes: 0 fine, 1 findings, 2 could not run.`;

const print = (text: string): void => {
	process.stdout.write(`${text}\n`);
};

const readArguments = () => {
	try {
		return parseArgs({
			allowPositionals: true,
			options: {
				against: { type: "string" },
				case: { type: "string" },
				help: { type: "boolean" },
				host: { type: "string" },
				json: { type: "boolean" },
				languages: { type: "string" },
				name: { type: "string" },
				port: { type: "string" },
				server: { type: "string" },
				"write-baseline": { type: "boolean" },
			},
			strict: true,
		});
	} catch (error) {
		// A mistyped option must not be ignored: the command could do another thing.
		process.stderr.write(
			`${error instanceof Error ? error.message : String(error)}\n${USAGE}\n`,
		);
		return process.exit(2);
	}
};

const { positionals, values } = readArguments();

type TextOption = Exclude<
	keyof typeof values,
	"help" | "json" | "write-baseline"
>;

const text = (name: TextOption): string | undefined => values[name];

/** Writes the result as JSON, or as the given text. */
const show = (data: unknown, plain: string): void => {
	print(values.json ? JSON.stringify(data, null, "\t") : plain);
};

const askInit = async (): Promise<InitOptions> => {
	const questions = [
		["name", "Name of the API", path.basename(process.cwd())],
		["case", "Case of fields and codes (camelCase or snake_case)", "camelCase"],
		["server", "Server (hono or fetch)", "fetch"],
		["languages", "Languages (typescript,php)", "typescript"],
	] as const;
	const answers: Partial<Record<string, string>> = {};
	const missing = questions.filter(([key]) => text(key) === undefined);
	if (missing.length > 0 && !(process.stdin.isTTY && !values.json)) {
		throw new Error(
			`Expected ${missing.map(([key]) => `--${key}`).join(" ")} when nobody can be asked.`,
		);
	}
	const reader =
		missing.length > 0
			? createInterface({ input: process.stdin, output: process.stdout })
			: undefined;
	for (const [key, question, fallback] of questions) {
		answers[key] =
			text(key) ??
			((await reader?.question(`${question} [${fallback}]: `)) || fallback);
	}
	reader?.close();
	const { case: fieldCase, languages = "", name = "", server } = answers;
	const list = languages.split(",").map((item) => item.trim());
	if (fieldCase !== "camelCase" && fieldCase !== "snake_case") {
		throw new Error(`Expected camelCase or snake_case, found "${fieldCase}".`);
	}
	if (server !== "hono" && server !== "fetch") {
		throw new Error(`Expected hono or fetch, found "${server}".`);
	}
	if (!list.every((item) => item === "typescript" || item === "php")) {
		throw new Error(`Expected typescript or php, found "${languages}".`);
	}
	if (!/^[A-Za-z][\w -]*$/u.test(name)) {
		throw new Error(`Expected a name of letters and digits, found "${name}".`);
	}
	return { fieldCase, languages: list, name, server };
};

const init = async (root: string): Promise<number> => {
	const options = await askInit();
	const created = await initProject(root, options);
	const needs = [
		"@padosoft/openapi",
		"zod",
		...(options.server === "hono" ? ["hono"] : []),
		...(options.languages.includes("typescript")
			? ["@tanstack/react-query (only for the generated queries)"]
			: []),
	];
	const notes = options.languages.includes("php")
		? [
				"For PHP code, add `laravelServer(…)` or `phpClient(…)` to `outputs` in openapi.config.ts: they need a folder and a namespace. See the README.",
			]
		: [];
	show(
		{ created, needs, notes },
		[
			"Created:",
			...created,
			`Install: ${needs.join(", ")}`,
			...notes,
			"Now run `openapi generate` and `openapi check`.",
		].join("\n"),
	);
	return 0;
};

const create = async (root: string): Promise<number> => {
	const [, kind, group, name] = positionals;
	const isGroup = kind === "group" && group !== undefined;
	const isEndpoint =
		kind === "endpoint" && group !== undefined && name !== undefined;
	const isEvent = kind === "event" && group !== undefined && name !== undefined;
	if (!(isGroup || isEndpoint || isEvent)) {
		throw new Error(
			`Expected "new group <group>", "new endpoint <group> <name>" or "new event <name> <type>".`,
		);
	}
	const { config } = await loadConfig(root);
	const event =
		isEvent && group && name
			? await addEvent(config, root, group, name)
			: undefined;
	const { files, next } = event
		? {
				files: event.files,
				next: [
					...event.next,
					"Replace every TODO, add an example, then run `openapi check`.",
				],
			}
		: isEndpoint && name
			? {
					files: await createEndpoint(config, root, group, name),
					next: [
						"Replace every TODO, then run `openapi generate` and `openapi check`.",
					],
				}
			: await addGroup(config, root, group ?? "");
	const created = files.map((file) => joinPosix(path.relative(root, file)));
	show({ created, next }, ["Created:", ...created, ...next].join("\n"));
	return 0;
};

const generate = async (root: string): Promise<number> => {
	const result = await runGenerate(await loadConfig(root));
	const failed = hasErrors(result.findings);
	show(
		result,
		[
			formatFindings(result.findings),
			...result.removed.map((file) => `Removed ${file}`),
			...result.kept.map(
				(file) =>
					`Left alone ${file}: it is no longer generated and lacks the mark of a generated file.`,
			),
			failed
				? "Nothing was written."
				: `Generated ${result.written.length} files.`,
		]
			.filter(Boolean)
			.join("\n"),
	);
	return failed ? 1 : 0;
};

const check = async (root: string): Promise<number> => {
	const findings = await runCheck(await loadConfig(root));
	const errors = findings.filter(({ severity }) => severity === "error").length;
	show(
		{ findings },
		findings.length === 0
			? "The API is in order."
			: `${formatFindings(findings)}\n${errors} errors, ${findings.length - errors} warnings.`,
	);
	return errors > 0 ? 1 : 0;
};

const diff = async (root: string): Promise<number> => {
	const project = await loadConfig(root);
	if (values["write-baseline"]) {
		const file = await writeBaseline(project);
		show({ written: [file] }, `Wrote ${file}.`);
		return 0;
	}
	const result = await runDiff(project, text("against"));
	const { compatible, findings } = result;
	show(
		result,
		[
			formatFindings(findings),
			...compatible.map(
				({ endpoint, location, message }) =>
					`compatible  ${endpoint ?? ""}  ${location}: ${message}`,
			),
			hasErrors(findings) ? "There are breaking changes." : "Nothing breaks.",
		]
			.filter(Boolean)
			.join("\n"),
	);
	return hasErrors(findings) ? 1 : 0;
};

const explain = (): number => {
	const [, code = ""] = positionals;
	const page = Object.hasOwn(PAGES, code) ? PAGES[code] : undefined;
	if (!page) {
		throw new Error(
			`Expected a code, found "${code}". Codes: ${Object.keys(PAGES).toSorted().join(", ")}.`,
		);
	}
	show(
		{ code, ...page },
		`${code}\n\n${page.about}\n\nWrong:\n  ${page.wrong}\n\nRight:\n  ${page.right}`,
	);
	return 0;
};

const list = async (root: string): Promise<number> => {
	const { config } = await loadConfig(root);
	const endpoints = listApi(config, positionals[1]);
	const events = listEvents(config, positionals[1]);
	show(
		{ endpoints, events },
		[
			...endpoints.map(
				({ deprecated, id, method, path: route, summary }) =>
					`${id}  ${method} ${route}  ${summary}${deprecated ? "  (deprecated)" : ""}`,
			),
			...events.map(
				({ description, type, webhook }) =>
					`${type}  ${webhook ? "webhook" : "event"}  ${description}`,
			),
		].join("\n"),
	);
	return 0;
};

const mock = async (root: string): Promise<number> => {
	const { config } = await loadConfig(root);
	const port = Number(text("port") ?? "4790");
	if (!(Number.isInteger(port) && port >= 0 && port <= 65_535)) {
		throw new Error(`Expected a port number, found "${text("port")}".`);
	}
	const host = text("host") ?? "127.0.0.1";
	const server = Bun.serve({
		fetch: createMockHandler(config),
		hostname: host,
		port,
	});
	const url = `http://${host}:${server.port}${config.serverUrl ?? ""}`;
	show({ url }, `Mock API at ${url}`);
	return 0;
};

const COMMANDS: Readonly<
	Record<string, (root: string) => number | Promise<number>>
> = { check, diff, explain, generate, init, list, mock, new: create };

const main = async (): Promise<number> => {
	const [command = ""] = positionals;
	const run = Object.hasOwn(COMMANDS, command) ? COMMANDS[command] : undefined;
	if (!run) {
		if (values.help || command === "help") {
			show({ usage: USAGE }, USAGE);
			return 0;
		}
		throw new Error(USAGE);
	}
	return await run(process.cwd());
};

try {
	process.exitCode = await main();
} catch (error) {
	const message =
		isRecord(error) && typeof error["message"] === "string"
			? error["message"]
			: String(error);
	if (values.json) {
		print(JSON.stringify({ error: message }, null, "\t"));
	} else {
		process.stderr.write(`${message}\n`);
	}
	process.exitCode = 2;
}

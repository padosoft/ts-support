import { afterAll, expect, test } from "bun:test";
import { cp, mkdir, mkdtemp, rm } from "node:fs/promises";
import path from "node:path";

/** Inside the package, so that the new project finds its dependencies. */
const scratch = path.join(import.meta.dir, "generated-copies");
await rm(scratch, { force: true, recursive: true });
await mkdir(scratch, { recursive: true });

afterAll(async () => {
	await rm(scratch, { force: true, recursive: true });
});

const bin = path.resolve(import.meta.dir, "../src/bin.ts");
const { version } = await Bun.file(
	path.join(import.meta.dir, "../package.json"),
).json();

/**
 * A project whose config imports a second copy of this package, while the
 * command that runs is the one of the sources.
 */
const projectWith = async (otherVersion: string): Promise<string> => {
	const root = await mkdtemp(path.join(scratch, "project-"));
	await Bun.write(path.join(root, "package.json"), '{ "name": "scratch" }');
	const copy = path.join(root, "node_modules/@padosoft/openapi-cli");
	await cp(path.resolve(import.meta.dir, "../src"), path.join(copy, "src"), {
		recursive: true,
	});
	await Bun.write(
		path.join(copy, "package.json"),
		JSON.stringify({
			exports: "./src/index.ts",
			name: "@padosoft/openapi-cli",
			type: "module",
			version: otherVersion,
		}),
	);
	return root;
};

const run = (cwd: string, ...args: string[]) => {
	const { exitCode, stderr } = Bun.spawnSync(["bun", bin, ...args], { cwd });
	return { exitCode, stderr: stderr.toString() };
};

test.each([
	["the same version", version, ""],
	[
		"another version",
		"9.9.9",
		`Warning: the config imports @padosoft/openapi-cli 9.9.9, and this command is ${version}. Install one version.\n`,
	],
])(
	"generators of a second copy with %s are recognised",
	async (_, otherVersion, warning) => {
		const root = await projectWith(otherVersion);
		const init = run(
			root,
			"init",
			"--name",
			"Notes",
			"--case",
			"camelCase",
			"--server",
			"fetch",
			"--languages",
			"typescript",
		);
		expect(init.exitCode).toBe(0);

		const generate = run(root, "generate");
		expect(generate.stderr).toBe(warning);
		expect(generate.exitCode).toBe(0);
		// The import of the API and the name of the client were filled in.
		const guide = await Bun.file(path.join(root, "AGENTS.md")).text();
		expect(guide).toContain("`NotesClient`");
		const groupClient = path.join(root, "client/src/generated/status-api.ts");
		expect(await Bun.file(groupClient).text()).toContain(
			'from "../../../src/api"',
		);

		const check = run(root, "check");
		expect(check.stderr).toBe(warning);
		expect(check.exitCode).toBe(0);
	},
	30_000,
);

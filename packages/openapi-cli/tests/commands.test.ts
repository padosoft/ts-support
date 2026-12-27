import { afterAll, expect, test } from "bun:test";
import { copyFile, cp, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { runDiff } from "../src/index";

/** Inside the package, so that the new project finds its dependencies. */
const scratch = path.join(import.meta.dir, "generated-commands");
await rm(scratch, { force: true, recursive: true });
await mkdir(scratch, { recursive: true });
const root = await mkdtemp(path.join(scratch, "project-"));
// Without its own package, the project would resolve this package to its `dist`.
await Bun.write(path.join(root, "package.json"), '{ "name": "scratch" }');
// The config of the new project imports the command's package: give it the sources.
const source = path.resolve(import.meta.dir, "../src/index.ts");
const stand = path.join(root, "node_modules/@padosoft/openapi-cli");
await Bun.write(
	path.join(stand, "package.json"),
	'{ "name": "@padosoft/openapi-cli", "type": "module", "exports": "./index.ts" }',
);
await Bun.write(
	path.join(stand, "index.ts"),
	`export * from "${source.replaceAll("\\", "/")}";\n`,
);

afterAll(async () => {
	await rm(scratch, { force: true, recursive: true });
});

const bin = path.resolve(import.meta.dir, "../src/bin.ts");

const runIn = (cwd: string, ...args: string[]) => {
	const { exitCode, stderr, stdout } = Bun.spawnSync(
		["bun", bin, ...args, "--json"],
		{ cwd },
	);
	return {
		data: JSON.parse(stdout.toString() || "{}"),
		exitCode,
		stderr: stderr.toString(),
	};
};

const run = (...args: string[]) => runIn(root, ...args);

/** Starts the generated server over HTTP and asks it once. */
const call = (route: string, cwd = root): { body: unknown; status: number } => {
	const { stderr, stdout } = Bun.spawnSync(
		[
			"bun",
			"-e",
			`const app = (await import("./src/server.ts")).default;
const server = Bun.serve({ fetch: app.fetch, hostname: "127.0.0.1", port: 0 });
const answer = await fetch(new URL("${route}", server.url));
console.log(JSON.stringify({ body: await answer.json(), status: answer.status }));
server.stop(true);`,
		],
		{ cwd },
	);
	return JSON.parse(stdout.toString() || JSON.stringify(stderr.toString()));
};

test("init, new, generate, check, a breaking change and diff", async () => {
	expect(run("init").exitCode).toBe(2);
	const init = run(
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
	expect(run("generate").exitCode).toBe(0);
	expect(run("check").data).toEqual({ findings: [] });
	expect(run("list").data.endpoints[0].id).toBe("status.get");
	// Anybody may ask for the status.
	expect(call("/status")).toEqual({ body: { status: "ok" }, status: 200 });
	expect(run("diff", "--write-baseline").exitCode).toBe(0);
	expect(run("diff").exitCode).toBe(0);

	expect(run("new", "group", "notes").data.next).toEqual([]);
	expect(run("new", "endpoint", "notes", "latest").exitCode).toBe(0);
	const unfinished = run("check");
	expect(unfinished.exitCode).toBe(1);
	expect(
		unfinished.data.findings.map(({ code }: { code: string }) => code),
	).toContain("placeholder_text");
	// A new endpoint is closed until resolveActor names a caller, scopes or not.
	expect(call("/notes/latest").status).toBe(401);
	const latest = path.join(root, "src/endpoints/notes/latest.endpoint.ts");
	const unscoped = await Bun.file(latest).text();
	await Bun.write(
		latest,
		unscoped.replace("	summary:", '	scopes: ["notes:read"],\n	summary:'),
	);
	expect(call("/notes/latest").status).toBe(401);

	const changed = path.join(root, "src/endpoints/status/get.endpoint.ts");
	const text = await Bun.file(changed).text();
	await Bun.write(changed, text.replace('z.literal("ok")', "z.int()"));
	const diff = run("diff");
	expect(diff.exitCode).toBe(1);
	expect(diff.data.findings[0]).toMatchObject({
		code: "type_changed",
		file: "src/endpoints/status/get.endpoint.ts",
		severity: "error",
	});

	const event = run("new", "event", "noteSaved", "com.example.note.saved");
	expect(event.data.next).toHaveLength(1);
	expect(event.data.created).toEqual(["src/events/note-saved.event.ts"]);
	expect(run("new", "event", "other", 'bad"type').exitCode).toBe(2);
	expect(run("list").data.events).toEqual([
		{
			description: "TODO",
			type: "com.example.note.saved.v1",
			webhook: false,
		},
	]);
	const incomplete = run("check");
	expect(incomplete.exitCode).toBe(1);
	expect(
		incomplete.data.findings
			.filter(
				({ file }: Record<string, string>) =>
					file === "src/events/note-saved.event.ts",
			)
			.map(({ code }: Record<string, string>) => code),
	).toEqual(["placeholder_text", "missing_example"]);
}, 30_000);

test("the hono variant of init starts and answers", async () => {
	const app = await mkdtemp(path.join(scratch, "hono-"));
	await Bun.write(path.join(app, "package.json"), '{ "name": "scratch-hono" }');
	await cp(path.join(root, "node_modules"), path.join(app, "node_modules"), {
		recursive: true,
	});
	const init = runIn(
		app,
		"init",
		"--name",
		"Notes",
		"--case",
		"snake_case",
		"--server",
		"hono",
		"--languages",
		"typescript",
	);
	expect(init.exitCode).toBe(0);
	expect(init.data.needs).toContain("hono");
	expect(await Bun.file(path.join(app, "src/server.ts")).text()).toContain(
		"mountOnHono(app, server);",
	);
	expect(runIn(app, "generate").exitCode).toBe(0);
	expect(runIn(app, "check").data).toEqual({ findings: [] });
	expect(call("/status", app)).toEqual({ body: { status: "ok" }, status: 200 });
}, 30_000);

test("mock answers over HTTP with the examples", async () => {
	const app = await mkdtemp(path.join(scratch, "mock-"));
	await Bun.write(path.join(app, "package.json"), '{ "name": "scratch-mock" }');
	await cp(path.join(root, "node_modules"), path.join(app, "node_modules"), {
		recursive: true,
	});
	runIn(
		app,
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
	expect(runIn(app, "mock", "--port", "nope").exitCode).toBe(2);
	const mock = Bun.spawn(["bun", bin, "mock", "--port", "0"], {
		cwd: app,
		stdout: "pipe",
	});
	try {
		const { value } = await mock.stdout.getReader().read();
		const url = /Mock API at (?<url>\S+)/u.exec(new TextDecoder().decode(value))
			?.groups?.["url"];
		expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/api\/v1$/u);
		const found = await fetch(`${url}/status`);
		expect(found.status).toBe(200);
		expect(await found.json()).toEqual({ status: "ok" });
		const missing = await fetch(`${url}/nothing`);
		expect(missing.status).toBe(404);
	} finally {
		mock.kill();
		await mock.exited;
	}
}, 30_000);

/** Git with a fixed author, and nothing of the settings of this computer. */
const git = (cwd: string, ...args: string[]): void => {
	const { exitCode, stderr } = Bun.spawnSync(
		[
			"git",
			"-c",
			"user.name=test",
			"-c",
			"user.email=test@example.com",
			"-c",
			"commit.gpgsign=false",
			"-c",
			"core.hooksPath=none",
			...args,
		],
		{ cwd },
	);
	expect(stderr.toString() && exitCode !== 0 ? stderr.toString() : "").toBe("");
};

test.each([".", "apps/api"])(
	"diff reads an earlier version from git, project at %s",
	async (folder) => {
		const repository = await mkdtemp(path.join(tmpdir(), "openapi-git-"));
		const app = path.join(repository, folder);
		await Bun.write(
			path.join(app, "package.json"),
			'{ "name": "scratch-git" }',
		);
		// The project needs its dependencies, which the temporary folder lacks.
		const local = await mkdtemp(path.join(scratch, "git-"));
		const released = path.join(local, "package.json");
		await Bun.write(released, '{ "name": "scratch-released" }');
		await cp(
			path.join(root, "node_modules"),
			path.join(local, "node_modules"),
			{
				recursive: true,
			},
		);
		runIn(
			local,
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
		expect(runIn(local, "diff", "--write-baseline").exitCode).toBe(0);
		const baseline = path.join("openapi", "baseline.json");
		await mkdir(path.join(app, "openapi"), { recursive: true });
		await copyFile(path.join(local, baseline), path.join(app, baseline));
		git(repository, "init", "--quiet");
		git(repository, "add", "--all");
		git(repository, "commit", "--quiet", "-m", "released");
		git(repository, "tag", "v1");

		// A breaking change, then the baseline written over: only git has v1.
		const endpoint = path.join(local, "src/endpoints/status/get.endpoint.ts");
		const text = await Bun.file(endpoint).text();
		await Bun.write(endpoint, text.replace('z.literal("ok")', "z.int()"));
		runIn(local, "diff", "--write-baseline");
		await copyFile(path.join(local, baseline), path.join(app, baseline));
		expect(runIn(local, "diff").exitCode).toBe(0);

		const config = (await import(path.join(local, "openapi.config.ts")))
			.default;
		const { api } = await import(path.join(local, "src/api.ts"));
		const project = {
			config: { ...config, contract: api },
			exportName: "api",
			root: app,
		};
		expect((await runDiff(project)).findings).toEqual([]);
		expect((await runDiff(project, "v1")).findings).toMatchObject([
			{ code: "type_changed", severity: "error" },
		]);
		await rm(repository, { force: true, recursive: true });
	},
	30_000,
);

test("commands that cannot run say why and exit with 2", () => {
	expect(run("diff", "--against=--output=x").data.error).toContain(
		"a git ref or a file",
	);
	expect(run("diff", "--against", "no-such-ref").exitCode).toBe(2);
	expect(run("explain", "nothing").exitCode).toBe(2);
	expect(run("new", "event", "x").data.error).toContain("<name> <type>");
	expect(run("nonsense").exitCode).toBe(2);
	expect(run("diff", "--agianst", "main").exitCode).toBe(2);
	expect(run("explain", "field_removed").data.code).toBe("field_removed");
});

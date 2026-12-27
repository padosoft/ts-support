import { expect, test } from "bun:test";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";

const GROUPS = 50;
const PER_GROUP = 10;
/** Raise these only after checking that a change really needs it. */
const MAX_INSTANTIATIONS = 1_500_000;
const MAX_CHECK_SECONDS = 5;

const writeGroup = (group: number): string => {
	const endpoints = Array.from({ length: PER_GROUP }, (_value, index) => index);
	return `import { z } from "zod";
import { defineEndpoint, defineEndpointGroup, defineRequest, defineResponse } from "../../src/index";
${endpoints
	.map(
		(index) => `const e${index} = defineEndpoint({
	agent: { expose: false }, description: "x", method: "PUT", path: "/x${index}/{id}", summary: "x",
	request: defineRequest({ body: z.object({ a${index}: z.string(), b: z.number() }), params: z.object({ id: z.string() }) }),
	responses: { 200: defineResponse({ body: z.object({ r${index}: z.string() }), description: "x" }) },
});`,
	)
	.join("\n")}
export const g${group} = defineEndpointGroup({
	description: "x", endpoints: { ${endpoints.map((index) => `e${index}`).join(", ")} }, id: "g${group}", path: "/g${group}", title: "x",
});
`;
};

test("types stay fast with 500 endpoints", async () => {
	const dir = path.join(import.meta.dir, "generated");
	const groups = Array.from({ length: GROUPS }, (_value, index) => index);
	await rm(dir, { force: true, recursive: true });
	await mkdir(dir, { recursive: true });
	await Promise.all(
		groups.map(
			async (group) =>
				await writeFile(path.join(dir, `g${group}.ts`), writeGroup(group)),
		),
	);
	const uses = groups.flatMap((group) =>
		Array.from(
			{ length: PER_GROUP },
			(_value, index) =>
				`export const u${group}_${index}: EndpointInfo<typeof big, "g${group}.e${index}">["response"][200]["body"] = { r${index}: "" };
export const i${group}_${index}: EndpointInput<typeof big, "g${group}.e${index}"> = { body: { a${index}: "", b: 1 }, params: { id: "" } };`,
		),
	);
	await writeFile(
		path.join(dir, "big.ts"),
		`import { defineApi, type EndpointInfo, type EndpointInput } from "../../src/index";
${groups.map((group) => `import { g${group} } from "./g${group}";`).join("\n")}
export const big = defineApi({ description: "x", groups: [${groups.map((group) => `g${group}`).join(", ")}], title: "x", version: "1" });
${uses.join("\n")}
`,
	);
	await writeFile(
		path.join(dir, "tsconfig.json"),
		JSON.stringify({
			compilerOptions: {
				declaration: false,
				isolatedDeclarations: false,
			},
			exclude: [],
			extends: "../tsconfig.json",
			include: ["*.ts"],
		}),
	);
	const { stdout } = Bun.spawnSync([
		"bunx",
		"tsc",
		"--noEmit",
		"--extendedDiagnostics",
		"-p",
		path.join(dir, "tsconfig.json"),
	]);
	await rm(dir, { force: true, recursive: true });
	const output = stdout.toString();
	const read = (name: string): number =>
		Number(
			new RegExp(`${name}:\\s+([\\d.]+)`, "u").exec(output)?.[1] ?? Number.NaN,
		);
	expect(output).not.toContain("error TS");
	console.info(
		`instantiations ${read("Instantiations")}, check ${read("Check time")}s`,
	);
	expect(read("Instantiations")).toBeLessThan(MAX_INSTANTIATIONS);
	expect(read("Check time")).toBeLessThan(MAX_CHECK_SECONDS);
}, 60_000);

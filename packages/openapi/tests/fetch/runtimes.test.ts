import { expect, test } from "bun:test";
import path from "node:path";

import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { chromium } from "playwright-core";

import { startServer } from "./server";
import { cases } from "./suite";

const bundle = async (entry: string): Promise<string> => {
	const { outputs } = await Bun.build({
		entrypoints: [path.join(import.meta.dir, entry)],
		target: "browser",
	});
	return (await outputs[0]?.text()) ?? "";
};

const ALL_PASS = { failures: [], ran: cases.length };

test("Node", async () => {
	const server = await startServer();
	const script = await bundle("script.ts");
	// Not `spawnSync`: the server must keep answering while Node runs.
	const node = Bun.spawn(["node", "--expose-gc", "--input-type=module", "-"], {
		stderr: "pipe",
		stdin: Buffer.from(
			`${script}\nconsole.log(JSON.stringify(await globalThis.runSuite(${JSON.stringify(server.url)})));`,
		),
		stdout: "pipe",
	});
	const [stdout, stderr] = await Promise.all([
		new Response(node.stdout).text(),
		new Response(node.stderr).text(),
	]);
	server.close();
	expect(stderr).toBe("");
	expect(JSON.parse(stdout)).toEqual(ALL_PASS);
}, 60_000);

test("Cloudflare Workers", async () => {
	const server = await startServer();
	const worker = new Miniflare(
		convertV4MiniflareOptions({
			compatibilityDate: "2026-12-01",
			modules: true,
			script: await bundle("worker.ts"),
		}),
	);
	const url = new URL(await worker.ready);
	url.searchParams.set("server", server.url);
	// Not the global `fetch`: another test file in this repository replaces it.
	const response = await worker.dispatchFetch(url);
	expect(await response.json()).toEqual(ALL_PASS);
	await worker.dispose();
	server.close();
}, 60_000);

test("browser", async () => {
	const server = await startServer();
	// Edge is part of Windows, so no browser has to be downloaded.
	const browser = await chromium.launch({ channel: "msedge" });
	const page = await browser.newPage();
	await page.goto(`${server.url}/page`);
	await page.addScriptTag({
		content: await bundle("script.ts"),
		type: "module",
	});
	await page.waitForFunction("globalThis.runSuite !== undefined");
	expect(
		await page.evaluate(`globalThis.runSuite(${JSON.stringify(server.url)})`),
	).toEqual(ALL_PASS);
	await browser.close();
	server.close();
}, 60_000);

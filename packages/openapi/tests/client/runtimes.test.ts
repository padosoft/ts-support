import { expect, test } from "bun:test";
import path from "node:path";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { chromium } from "playwright-core";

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
	const script = await bundle("script.ts");
	const { stderr, stdout } = Bun.spawnSync(
		["node", "--input-type=module", "-"],
		{
			stdin: Buffer.from(
				`${script}\nconsole.log(JSON.stringify(await globalThis.runSuite()));\nprocess.exit(0);`,
			),
		},
	);
	expect(stderr.toString()).toBe("");
	expect(JSON.parse(stdout.toString())).toEqual(ALL_PASS);
}, 60_000);

test("Cloudflare Workers", async () => {
	const worker = new Miniflare(
		convertV4MiniflareOptions({
			compatibilityDate: "2026-12-01",
			modules: true,
			script: await bundle("worker.ts"),
		}),
	);
	// Not the global `fetch`: another test file in this repository replaces it.
	const response = await worker.dispatchFetch(await worker.ready);
	expect(await response.json()).toEqual(ALL_PASS);
	await worker.dispose();
}, 60_000);

test("browser", async () => {
	// Edge is part of Windows, so no browser has to be downloaded.
	const browser = await chromium.launch({ channel: "msedge" });
	const page = await browser.newPage();
	// A secure origin, as an application has, so `crypto.randomUUID` is there.
	await page.route("**/*", (route) =>
		route.fulfill({ body: "<title>test</title>", contentType: "text/html" }),
	);
	await page.goto("https://notes.test/");
	await page.addScriptTag({
		content: await bundle("script.ts"),
		type: "module",
	});
	await page.waitForFunction("globalThis.runSuite !== undefined");
	expect(await page.evaluate("globalThis.runSuite()")).toEqual(ALL_PASS);
	await browser.close();
}, 60_000);

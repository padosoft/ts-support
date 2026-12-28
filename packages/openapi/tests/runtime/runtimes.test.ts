import { expect, test } from "bun:test";
import path from "node:path";
import { gzipSync } from "node:zlib";

import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { chromium } from "playwright-core";

import { runSuite } from "./suite";

const EXPECTED = ["à/b café", "notFound", "validationFailed"];
/** Size of the client in the website, compressed. Raise only with a good reason. */
const MAX_CLIENT_BYTES = 2700;

const root = import.meta.dir;

const bundle = async (entry: string): Promise<string> => {
	const { outputs } = await Bun.build({
		entrypoints: [entry],
		minify: true,
		target: "browser",
	});
	return (await outputs[0]?.text()) ?? "";
};

test("Bun", async () => {
	expect(await runSuite()).toEqual(EXPECTED);
});

test("Node", async () => {
	const script = await bundle(path.join(root, "script.ts"));
	const { stderr, stdout } = Bun.spawnSync(
		["node", "--input-type=module", "-"],
		{
			stdin: Buffer.from(
				`${script}\nconsole.log(JSON.stringify(await globalThis.result));`,
			),
		},
	);
	expect(stderr.toString()).toBe("");
	expect(JSON.parse(stdout.toString())).toEqual(EXPECTED);
}, 20_000);

test("Cloudflare Workers", async () => {
	const worker = new Miniflare(
		convertV4MiniflareOptions({
			compatibilityDate: "2026-12-01",
			modules: true,
			script: await bundle(path.join(root, "worker.ts")),
		}),
	);
	// Not the global `fetch`: another test file in this repository replaces it.
	const response = await worker.dispatchFetch(await worker.ready);
	expect(await response.json()).toEqual(EXPECTED);
	await worker.dispose();
}, 30_000);

test("browser", async () => {
	// Edge is part of Windows, so no browser has to be downloaded.
	const browser = await chromium.launch({ channel: "msedge" });
	const page = await browser.newPage();
	await page.addScriptTag({
		content: await bundle(path.join(root, "script.ts")),
		type: "module",
	});
	await page.waitForFunction("globalThis.result");
	expect(await page.evaluate("globalThis.result")).toEqual(EXPECTED);
	await browser.close();
}, 30_000);

test("the client stays small and carries no schema library", async () => {
	const code = await bundle(path.join(root, "../../src/client/index.ts"));
	const size = gzipSync(code).byteLength;
	console.info(`client ${size} bytes`);
	expect(size).toBeLessThan(MAX_CLIENT_BYTES);
	expect(code).not.toContain("~standard");
});

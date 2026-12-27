import { expect, test } from "bun:test";
import path from "node:path";

import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { chromium } from "playwright-core";

import { runEventSuite } from "./suite";

const EXPECTED = [
	"ed25519 true",
	"rfc9530 4/4",
	"rfc9421 8/8",
	"php verified",
	"typescript verified",
	"delivered 204",
];

const bundle = async (entry: string): Promise<string> => {
	const { outputs } = await Bun.build({
		entrypoints: [path.join(import.meta.dir, entry)],
		minify: true,
		target: "browser",
	});
	return (await outputs[0]?.text()) ?? "";
};

test("Bun", async () => {
	expect(await runEventSuite()).toEqual(EXPECTED);
});

test("Node", async () => {
	const script = await bundle("script.ts");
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
			script: await bundle("worker.ts"),
		}),
	);
	// Not the global `fetch`: another test file in this repository replaces it.
	const address = await worker.ready;
	const response = await worker.dispatchFetch(address);
	expect(await response.json()).toEqual(EXPECTED);
	// Two requests at once that wait for one fetch of the keys.
	const answers = await Promise.all(
		[1, 2].map(async () => {
			const found = await worker.dispatchFetch(new URL("/keys", address));
			return await found.json();
		}),
	);
	const key = { fetched: 1, found: "test-key-ed25519" };
	expect(answers).toEqual([key, key]);
	// A fetch whose request has ended can never settle: it is begun again.
	await (await worker.dispatchFetch(new URL("/hang-up", address))).text();
	await new Promise((resolve) => setTimeout(resolve, 200));
	const after = await Promise.all(
		[1, 2].map(async () => {
			const found = await worker.dispatchFetch(new URL("/after", address));
			return [found.status, await found.json().catch(() => null)];
		}),
	);
	const recovered = [200, { found: "test-key-ed25519" }];
	expect(after).toEqual([recovered, recovered]);
	await worker.dispose();
}, 30_000);

test("browser", async () => {
	// Edge is part of Windows, so no browser has to be downloaded.
	const browser = await chromium.launch({ channel: "msedge" });
	const page = await browser.newPage();
	// Web Crypto needs a secure context, which a blank page is not.
	await page.route("https://events.test/", (route) =>
		route.fulfill({ body: "<title>events</title>", contentType: "text/html" }),
	);
	await page.goto("https://events.test/");
	await page.addScriptTag({
		content: await bundle("script.ts"),
		type: "module",
	});
	await page.waitForFunction("globalThis.result");
	expect(await page.evaluate("globalThis.result")).toEqual(EXPECTED);
	await browser.close();
}, 30_000);

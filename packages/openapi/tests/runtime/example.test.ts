import { expect, test } from "bun:test";
import path from "node:path";

import { server } from "./example";

test("the code in the README is the tested example", async () => {
	const readme = await Bun.file(
		path.join(import.meta.dir, "../../README.md"),
	).text();
	const example = [
		await Bun.file(path.join(import.meta.dir, "example.ts")).text(),
		// The snippets about conventions and the newer endpoint fields.
		await Bun.file(path.join(import.meta.dir, "../feature-fixture.ts")).text(),
		// The snippets about events and webhooks.
		await Bun.file(path.join(import.meta.dir, "../events/example.ts")).text(),
		await Bun.file(
			path.join(import.meta.dir, "../events/send-example.ts"),
		).text(),
		await Bun.file(path.join(import.meta.dir, "../events/send-node.ts")).text(),
		await Bun.file(
			path.join(import.meta.dir, "../events/send-worker.ts"),
		).text(),
		await Bun.file(
			path.join(import.meta.dir, "../events/senders-example.ts"),
		).text(),
		// The snippets about the client.
		await Bun.file(path.join(import.meta.dir, "client-example.ts")).text(),
	].join("\n");
	const blocks = [...readme.matchAll(/```ts\n(?<code>[\s\S]*?)\n```/gu)];
	expect(blocks).toHaveLength(14);
	for (const { groups } of blocks) {
		expect(example).toContain(groups?.["code"] ?? "missing");
	}
});

test("the example answers", async () => {
	const found = await server.fetch(new Request("http://notes.test/notes/a"));
	expect(await found.json()).toEqual({ id: "a", text: "Hello" });
	const missing = await server.fetch(new Request("http://notes.test/notes/b"));
	expect(missing.status).toBe(404);
	expect(await missing.json()).toMatchObject({ code: "noteNotFound" });
});

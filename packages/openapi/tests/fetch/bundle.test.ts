import { expect, test } from "bun:test";
import path from "node:path";
import { gzipSync } from "node:zlib";

/** `createFetch` with the four policies, compressed. Raise only with a good reason. */
const MAX_PIPELINE_BYTES = 3600;

const index = path
	.join(import.meta.dir, "../../src/client/fetch/index.ts")
	.replaceAll("\\", "/");

const bundle = async (names: readonly string[]): Promise<string> => {
	const list = names.join(", ");
	const virtual = path.join(import.meta.dir, "virtual-entry.ts");
	const { outputs } = await Bun.build({
		entrypoints: [virtual],
		files: {
			[virtual]: `import { ${list} } from "${index}";\nObject.assign(globalThis, { ${list} });`,
		},
		minify: true,
		target: "browser",
	});
	return (await outputs[0]?.text()) ?? "";
};

/** A string that only that part of the code holds. */
const MARKS: Readonly<Record<string, string>> = {
	auth: "step_up_required",
	dedupe: "if-none-match",
	readEventStream: "last-event-id",
	retry: "idempotency_in_progress",
	timeout: "No answer within",
};

for (const [name, mark] of Object.entries(MARKS)) {
	test(`${name} is left out unless imported`, async () => {
		const others = Object.keys(MARKS).filter((other) => other !== name);
		expect(await bundle(["createFetch", name])).toContain(mark);
		expect(await bundle(["createFetch", ...others])).not.toContain(mark);
	});
}

test("the pipeline stays small", async () => {
	const sizes = await Promise.all(
		[
			["createFetch"],
			["createFetch", "timeout", "auth", "dedupe", "retry"],
			["createEventStreamParser", "readEventStream"],
		].map(async (names) => gzipSync(await bundle(names)).byteLength),
	);
	console.info(
		`createFetch ${sizes[0]}, with policies ${sizes[1]}, events ${sizes[2]} bytes`,
	);
	expect(sizes[1]).toBeLessThan(MAX_PIPELINE_BYTES);
});

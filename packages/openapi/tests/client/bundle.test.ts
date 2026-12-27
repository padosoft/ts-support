import { expect, test } from "bun:test";
import path from "node:path";
import { gzipSync } from "node:zlib";

const SOURCE = path.join(import.meta.dir, "../../src/client");

/** The minified code of an application that imports these names. */
const bundle = async (...imports: [string, string][]): Promise<string> => {
	const entry = path.join(SOURCE, "size-entry.ts");
	const code = imports
		.map(([name, from]) => `export { ${name} } from "./${from}";`)
		.join("\n");
	const { outputs } = await Bun.build({
		entrypoints: [entry],
		files: { [entry]: code },
		minify: true,
		target: "browser",
	});
	return (await outputs[0]?.text()) ?? "";
};

const CORE: [string, string] = ["ContractClient", "index"];

// Name, what it imports beside the client, and the bytes it may add, gzipped.
const FEATURES: [string, string, string, number][] = [
	["timeout", "timeout", "fetch/timeout", 1200],
	["auth", "auth", "fetch/auth", 900],
	["dedupe", "dedupe", "fetch/dedupe", 1300],
	["retry", "retry", "fetch/retry", 1250],
	["pages", "callPages", "pages", 550],
	["infinite queries", "infinitePages", "infinite", 400],
	["operations", "callOperation", "operations", 1850],
	["approvals", "callApprovableOperation", "operations", 2100],
	["streams", "openStream", "streams", 2700],
	["React Native", "createReactNativeRuntime", "react-native", 300],
];

test("each feature costs only what it brings", async () => {
	const size = (code: string) => gzipSync(code).byteLength;
	const core = await bundle(CORE);
	const report = [`core ${size(core)}`];

	for (const [name, symbol, from, limit] of FEATURES) {
		// one build after the other
		const added = size(await bundle(CORE, [symbol, from])) - size(core);
		report.push(`${name} +${added}`);
		expect(added).toBeLessThan(limit);
	}

	console.log(report.join(", "));
	// Words that only the features contain.
	expect(core).not.toContain("Last-Event-ID");
	expect(core).not.toContain("last-event-id");
	expect(core).not.toContain("OperationCancelledError");
	expect(core).not.toContain("repeated the cursor");
});

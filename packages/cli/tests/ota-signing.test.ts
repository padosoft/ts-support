import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const CLI = join(import.meta.dir, "../src/index.ts");

const temporaryDirs: string[] = [];
/** An app folder, with a certificate at `certificate` when given. Only its presence matters here. */
const createApp = (certificate?: string) => {
	const dir = mkdtempSync(join(tmpdir(), "ota-signing-"));
	temporaryDirs.push(dir);
	if (certificate) {
		mkdirSync(dirname(join(dir, certificate)), { recursive: true });
		writeFileSync(join(dir, certificate), "certificate");
	}
	return dir;
};
const signedApp = () => createApp("certs/ota-signing.pem");

afterAll(() => {
	for (const dir of temporaryDirs)
		rmSync(dir, { recursive: true, force: true });
});

const run = (args: string[], cwd: string, key?: string) => {
	const result = Bun.spawnSync(
		[process.execPath, CLI, "release", "ota-signing", ...args],
		{
			cwd,
			env: {
				PATH: process.env["PATH"] ?? "",
				...(key === undefined ? {} : { OTA_SIGNING_PRIVATE_KEY: key }),
			},
		},
	);
	return {
		code: result.exitCode,
		stdout: result.stdout.toString(),
		stderr: result.stderr.toString(),
	};
};

describe("release ota-signing", () => {
	test("enabled follows the certificate, and prints only the answer", () => {
		expect(run(["enabled"], createApp()).stdout).toBe("false\n");
		expect(run(["enabled"], signedApp()).stdout).toBe("true\n");
		expect(
			run(
				["enabled", "--certificate", "keys/app.pem"],
				createApp("keys/app.pem"),
			).stdout,
		).toBe("true\n");
	});

	test("check-key fails without a key and says nothing was published", () => {
		const app = signedApp();
		for (const key of [undefined, "", join(app, "missing.pem")]) {
			const result = run(["check-key"], app, key);
			expect(result.code).toBe(1);
			expect(result.stderr).toContain("Nothing was published");
		}
	});

	test("check-key passes with the key file and prints nothing", () => {
		const app = signedApp();
		const file = join(app, "key.pem");
		// Not a key: the shape the check looks for is enough.
		writeFileSync(file, ["placeholder", "PRIVATE KEY", "body"].join("\n"));
		expect(run(["check-key"], app, file)).toEqual({
			code: 0,
			stdout: "",
			stderr: "",
		});
	});

	test("an unknown action fails", () => {
		const result = run(["publish"], createApp());
		expect(result.code).toBe(1);
		expect(result.stderr).toContain("enabled or check-key");
	});
});

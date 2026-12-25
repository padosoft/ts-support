import { existsSync, readFileSync } from "node:fs";

/** Same defaults as `@padosoft/expo/ota-signing`, which signs the app config. */
const CERTIFICATE_PATH = "certs/ota-signing.pem";
const KEY_VARIABLE = "OTA_SIGNING_PRIVATE_KEY";

/**
 * The EAS Update code signing steps of the release workflows, run from the app folder.
 *
 * - `enabled`: prints `true` when the app has its certificate, `false` otherwise.
 * - `check-key`: fails when the private key is missing. The key is never printed or copied; that it matches the
 *   certificate is checked by `eas update`.
 */
export function releaseOtaSigning(
	action: string,
	opts: { certificate?: string },
): void {
	const certificate = opts.certificate ?? CERTIFICATE_PATH;

	if (action === "enabled") {
		console.log(String(existsSync(certificate)));
		return;
	}
	if (action !== "check-key") {
		throw new Error(`Unknown action "${action}": use enabled or check-key`);
	}

	const path = process.env[KEY_VARIABLE];
	const hasKey =
		!!path &&
		existsSync(path) &&
		readFileSync(path, "utf-8").includes("PRIVATE KEY");
	if (!hasKey) {
		throw new Error(
			`OTA code signing is enabled (${certificate}) but the private key is missing: ` +
				`create the secret file variable ${KEY_VARIABLE} in this project and environment. ` +
				"Nothing was published.",
		);
	}
}

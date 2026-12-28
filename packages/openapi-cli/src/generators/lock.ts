import { createHash } from "node:crypto";
import { mkdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { isRecord } from "../json";

/** A lock older than this was left by a run that stopped. */
const ABANDONED_MS = 60_000;
/** How long a run waits in silence. */
const QUIET_MS = 2000;
/** Windows answers these for a moment while a folder is being removed. */
const TAKEN = new Set<unknown>(["EACCES", "EEXIST", "EPERM"]);

const lockOf = (folder: string): string => {
	const key = process.platform === "win32" ? folder.toLowerCase() : folder;
	const hash = createHash("sha256").update(key).digest("hex").slice(0, 16);
	return path.join(tmpdir(), `openapi-generate-${hash}.lock`);
};

const acquire = async (lock: string): Promise<void> => {
	const give = Date.now() + 2 * ABANDONED_MS;
	let tell = Date.now() + QUIET_MS;
	for (;;) {
		try {
			await mkdir(lock);
			return;
		} catch (error) {
			if (!(isRecord(error) && TAKEN.has(error["code"])) || Date.now() > give) {
				throw error;
			}
		}
		const made = await stat(lock).catch(() => undefined);
		if (made && Date.now() - made.mtimeMs > ABANDONED_MS) {
			await rm(lock, { force: true, recursive: true });
		}
		if (Date.now() > tell) {
			tell = Number.POSITIVE_INFINITY;
			// Not stdout, which may be read as JSON.
			process.stderr.write(
				`Another generate is writing here. Waiting for it; a lock left by a stopped run is taken over after ${ABANDONED_MS / 1000} seconds (${lock}).\n`,
			);
		}
		await sleep(20);
	}
};

/**
 * Runs `work` while no other run of this computer writes into these folders.
 * The locks are kept outside the project, and taken in one order.
 */
export const withLocks = async <Result>(
	folders: readonly string[],
	work: () => Promise<Result>,
): Promise<Result> => {
	const locks = [...new Set(folders.map(lockOf))].toSorted();
	const held: string[] = [];
	try {
		for (const lock of locks) {
			await acquire(lock);
			held.push(lock);
		}
		return await work();
	} finally {
		for (const lock of held) {
			await rm(lock, { force: true, recursive: true });
		}
	}
};

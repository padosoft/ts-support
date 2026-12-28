import { randomUUID } from "node:crypto";
import { link, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { isRecord } from "../json";

const codeOf = (error: unknown): unknown =>
	isRecord(error) ? error["code"] : undefined;

/** Windows refuses a rename for a moment while another program reads the file. */
const BUSY = new Set<unknown>(["EACCES", "EBUSY", "EPERM"]);

const replace = async (from: string, to: string): Promise<void> => {
	for (let attempt = 1; ; attempt += 1) {
		try {
			await rename(from, to);
			return;
		} catch (error) {
			if (attempt === 10 || !BUSY.has(codeOf(error))) {
				throw error;
			}
			await sleep(attempt * 10);
		}
	}
};

/** Writes the content beside the file, hands it over, and removes what is left. */
const throughTemporary = async <Result>(
	file: string,
	content: string,
	place: (temporary: string) => Promise<Result>,
): Promise<Result> => {
	const temporary = path.join(
		path.dirname(file),
		`.${path.basename(file)}.${randomUUID().slice(0, 8)}.tmp`,
	);
	try {
		await writeFile(temporary, content, { flag: "wx" });
		return await place(temporary);
	} finally {
		await rm(temporary, { force: true });
	}
};

/** Replaces or creates a file, so that it is never seen half written. */
export const writeWhole = async (
	file: string,
	content: string,
): Promise<void> => {
	await throughTemporary(file, content, (temporary) =>
		replace(temporary, file),
	);
};

/**
 * Creates a file the same way, and leaves one that exists alone.
 *
 * @returns Whether the file was created.
 */
export const createWhole = async (
	file: string,
	content: string,
): Promise<boolean> =>
	await throughTemporary(file, content, async (temporary) => {
		try {
			// A link fails when the name is taken, which a rename would not.
			await link(temporary, file);
			return true;
		} catch (error) {
			if (codeOf(error) === "EEXIST") {
				return false;
			}
			// A file system without hard links: create in place, still exclusively.
			try {
				await writeFile(file, content, { flag: "wx" });
				return true;
			} catch (fallback) {
				if (codeOf(fallback) === "EEXIST") {
					return false;
				}
				throw fallback;
			}
		}
	});

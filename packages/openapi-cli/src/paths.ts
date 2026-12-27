import path from "node:path";

/** A path with forward slashes and no `./` or doubled separators. */
export const toPosix = (file: string): string =>
	path.posix.normalize(file.replaceAll("\\", "/")).replace(/\/$/u, "");

/** Joins parts of a relative path with forward slashes. */
export const joinPosix = (...parts: readonly string[]): string =>
	toPosix(path.posix.join(...parts.map(toPosix)));

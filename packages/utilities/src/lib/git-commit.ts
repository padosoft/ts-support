/** A lowercase git SHA, short or full, with `-dirty` for a tree with changes. */
const BUILD_COMMIT = /^[0-9a-f]{7,40}(-dirty)?$/;

/**
 * The value when it is a commit as `resolveGitCommit` records it, otherwise
 * `undefined`. Safe in every runtime.
 */
export const parseGitCommit = (value: unknown): string | undefined =>
	typeof value === "string" && BUILD_COMMIT.test(value) ? value : undefined;

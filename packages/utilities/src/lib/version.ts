const MAX_SEGMENTS = 8;
const LEADING_NUMBERS = /^v?(\d+(?:\.\d+)*)/i;

/**
 * The numbers of the leading `major[.minor[.patch…]]` of a version, with or
 * without a `v`. Anything after them is cut: collecting every run of digits
 * would read `3.2.1-rc.4` as newer than `3.2.1`, and a build number in brackets
 * as a segment.
 */
export const parseVersion = (version: string): number[] | undefined =>
	LEADING_NUMBERS.exec(version.trim())?.[1]
		?.split(".")
		.slice(0, MAX_SEGMENTS)
		.map(Number);

/**
 * -1 when `version` is older than `other`, 1 when newer, 0 when they are equal,
 * and `undefined` when either cannot be read. Segments compare as numbers, and a
 * missing one counts as zero.
 */
export const compareVersions = (
	version: string,
	other: string,
): -1 | 0 | 1 | undefined => {
	const left = parseVersion(version);
	const right = parseVersion(other);
	if (!left || !right) return undefined;

	const length = Math.max(left.length, right.length);
	for (let i = 0; i < length; i++) {
		const difference = (left[i] ?? 0) - (right[i] ?? 0);
		if (difference !== 0) return difference < 0 ? -1 : 1;
	}
	return 0;
};

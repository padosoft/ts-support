const split = (path: string): string[] => path.split("/").filter(Boolean);

/**
 * Sorts paths in the order they must be tried: at the first segment that
 * differs in kind, fixed text goes before a parameter. So `/notes/tags` wins
 * over `/notes/{id}`, and `/{id}/archive` over `/{id}/{tag}`.
 *
 * Every router must use it, or the same request reaches different endpoints on different hosts.
 */
export const comparePaths = (left: string, right: string): number => {
	const leftSegments = split(left);
	const rightSegments = split(right);

	// Paths of different length never match the same request. Grouping them keeps the order consistent.
	if (leftSegments.length !== rightSegments.length) {
		return leftSegments.length - rightSegments.length;
	}

	for (const [index, segment] of leftSegments.entries()) {
		const difference =
			Number(segment.startsWith("{")) -
			Number(rightSegments[index]?.startsWith("{"));

		if (difference !== 0) {
			return difference;
		}
	}

	return 0;
};

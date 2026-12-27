/** Any JSON object. */
export type JsonRecord = Readonly<Record<string, unknown>>;

/** True for an object that is not a list. */
export const isRecord = (value: unknown): value is JsonRecord =>
	typeof value === "object" && value !== null && !Array.isArray(value);

/** The object, or an empty one. */
export const toRecord = (value: unknown): JsonRecord =>
	isRecord(value) ? value : {};

/** The list, or an empty one. */
export const toList = (value: unknown): readonly unknown[] =>
	Array.isArray(value) ? value : [];

/** Compares texts by code unit, so the order is the same on every system. */
export const compareText = (left: string, right: string): number => {
	if (left === right) {
		return 0;
	}
	return left < right ? -1 : 1;
};

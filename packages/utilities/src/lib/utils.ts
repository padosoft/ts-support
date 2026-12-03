import type { WithoutKeys } from "../types/utils";

export const fillArray = <T>(obj: T, n = 8): T[] =>
	Array.from({ length: n }, () => ({ ...obj }));

export const toPascalCase = (string: string): string => {
	"worklet";
	return `${string}`
		.toLowerCase()
		.replace(new RegExp(/[-_]+/, "g"), " ")
		.replace(new RegExp(/[^\w\s]/, "g"), "")
		.replace(
			new RegExp(/\s+(.)(\w*)/, "g"),
			(_, $2, $3) => `${$2.toUpperCase() + $3}`,
		)
		.replace(new RegExp(/\w/), (s) => s.toUpperCase());
};

export const isColor = (str: string): boolean =>
	/^#([0-9A-Fa-f]{3}){1,2}$|^rgb/.test(str);

export const sleep = (ms = 5000): Promise<void> =>
	new Promise<void>((r) => setTimeout(() => r(), ms));

/** True for any object that is not an array. */
export const isObject = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const withoutKeys = (value: unknown, keys: ReadonlySet<string>): unknown => {
	if (Array.isArray(value)) return value.map((item) => withoutKeys(item, keys));
	if (!isObject(value)) return value;

	const prototype = Object.getPrototypeOf(value);
	if (prototype !== Object.prototype && prototype !== null) return value;

	// fromEntries defines own properties: a "__proto__" key stays a key.
	return Object.fromEntries(
		Object.entries(value)
			.filter(([key]) => !keys.has(key))
			.map(([key, item]) => [key, withoutKeys(item, keys)]),
	);
};

/**
 * A copy of `value` without the given keys, at every depth of its plain objects
 * and arrays. Other instances (`Date`, `Map`, classes) are kept as they are.
 */
export const removeKeys = <O extends object, K extends string>(
	value: O,
	keys: readonly K[],
): string extends K ? O : WithoutKeys<O, K> =>
	withoutKeys(value, new Set<string>(keys)) as string extends K
		? O
		: WithoutKeys<O, K>;

/** A random element. Not for security decisions: it uses `Math.random`. */
export const getRandomEl = <T>(values: readonly T[]): T | undefined =>
	values[Math.floor(Math.random() * values.length)];

/** Arithmetic mean; `NaN` without values. */
export const average = (values: readonly number[]): number =>
	values.reduce((sum, value) => sum + value, 0) / values.length;

/** Population standard deviation; `NaN` without values. */
export const standardDeviation = (
	values: readonly number[],
	mean: number = average(values),
): number => Math.sqrt(average(values.map((value) => (value - mean) ** 2)));

/** Anything thrown, as an `Error`. An `Error` is returned as it is. */
export const toError = (value: unknown): Error =>
	value instanceof Error ? value : new Error(String(value));

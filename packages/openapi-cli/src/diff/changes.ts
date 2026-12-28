import type { DiffCode } from "../pages";

/** Which way a value travels. A request is sent by callers, an answer by the server. */
export type Direction = "request" | "response";

/** One difference between two models. */
export interface Change {
	/** `compatible` changes have no code page. */
	readonly code: DiffCode | "compatible";
	readonly compatibility: "breaking" | "compatible" | "warning";
	readonly endpoint?: string | undefined;
	/** What changed, such as `request body.title`. */
	readonly location: string;
	readonly message: string;
}

/** Where comparisons write what they find. */
export interface Reporter {
	/** A change that callers must hear about. */
	readonly add: (
		code: DiffCode,
		location: string,
		message: string,
		compatibility?: Change["compatibility"],
	) => void;
	/** A change that keeps every caller working. */
	readonly allow: (location: string, message: string) => void;
}

import type { EndpointDetails } from "../index";

import type { Actor } from "./actor";
import type { ReadRequest } from "./read-request";

/** One request that passed its checks. */
export interface Call<Context> {
	readonly actor: Actor | undefined;
	readonly context: Context;
	readonly endpoint: EndpointDetails;
	readonly ifMatch: string | undefined;
	readonly input: ReadRequest["input"];
	readonly instance: string;
	readonly request: Request;
}

/** How far a request got, which decides what happens to its idempotency key. */
export interface Progress {
	phase: "answered" | "before" | "handler";
}

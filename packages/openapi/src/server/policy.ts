import type { EndpointDetails } from "../index";

import type { Actor } from "./actor";

type Awaitable<Value> = Promise<Value> | Value;

/** The record a request is about. */
export interface Subject {
	/** Whatever the policy and the handler need to know about it. */
	readonly data?: unknown;
	/** Current `ETag`. `If-Match` is checked against it before the handler runs. */
	readonly etag?: string;
}

export interface SubjectArguments<Context> {
	readonly actor: Actor | undefined;
	readonly context: Context;
	readonly endpoint: EndpointDetails;
	/** The validated request. */
	readonly input: unknown;
}

/** Loads the record a request is about, with its current version. */
export interface SubjectResolver<Context = unknown> {
	/**
	 * Returns `undefined` when the endpoint is about no record. Throw a
	 * `ContractError` with `builtInErrors.notFound` when the record does not
	 * exist or the caller may not see it.
	 */
	readonly resolve: (
		args: SubjectArguments<Context>,
	) => Awaitable<Subject | undefined>;
}

export type PolicyDecision =
	| {
			readonly decision: "ask";
			/**
			 * Address where the proposal can be read, sent as `Location`. Without it
			 * the caller cannot find out what the person decided.
			 */
			readonly location: string;
			/** Body of the 202 answer, matching `agentApproval` of the API. */
			readonly proposal: unknown;
	  }
	| { readonly decision: "allow" }
	| { readonly decision: "deny"; readonly detail?: string };

export interface PolicyArguments<Context> extends SubjectArguments<Context> {
	/** The `describe` sentence of the endpoint, filled with the input. */
	readonly description: string | undefined;
	readonly subject: Subject | undefined;
}

/** Decides whether an action runs, is refused, or waits for a person. */
export interface ActionPolicy<Context = unknown> {
	readonly decide: (
		args: PolicyArguments<Context>,
	) => Awaitable<PolicyDecision>;
}

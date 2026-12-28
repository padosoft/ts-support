import { type ApprovalFollow, checkApprovalFollow } from "./approval-follow";
import { checkKeys, type NoUnknownKeys } from "./check-keys";
import type { AnySchema } from "./schema";

/** How an agent may use an endpoint. */
export type AgentPolicy =
	| {
			readonly expose: false;
			/** Why agents are kept out. */
			readonly reason?: string;
	  }
	| {
			readonly effect: "read";
			readonly expose: true;
			/** True when the answer contains text written by third parties, such as emails. */
			readonly untrustedContent?: boolean;
	  }
	| {
			/**
			 * One plain sentence shown to the person who approves the action. Parts
			 * in braces are JSON Pointers into the validated input:
			 * `"Change the text of variant {/params/variant_id}"`.
			 */
			readonly describe?: string;
			/** `propose` creates something a person must confirm, `write` changes data. */
			readonly effect: "propose" | "write";
			readonly expose: true;
			/** True when the answer contains text written by third parties. */
			readonly untrustedContent?: boolean;
	  };

const PLACEHOLDER = /\{([^{}]*)\}/gu;
const PARTS: ReadonlySet<string> = new Set([
	"body",
	"cookies",
	"headers",
	"params",
	"query",
]);

const toSegments = (pointer: string): string[] =>
	pointer
		.slice(1)
		.split("/")
		.map((segment) => segment.replaceAll("~1", "/").replaceAll("~0", "~"));

/**
 * The JSON Pointers a `describe` template uses.
 *
 * @throws {Error} When braces do not hold a pointer into a part of the input.
 */
export const listTemplatePointers = (template: string): readonly string[] => {
	const pointers = [...template.matchAll(PLACEHOLDER)].map(
		([, pointer = ""]) => pointer,
	);
	const rest = template.replaceAll(PLACEHOLDER, "");

	for (const pointer of pointers) {
		const [part = ""] = toSegments(pointer);

		if (!(pointer.startsWith("/") && PARTS.has(part))) {
			throw new Error(
				`Expected a JSON Pointer such as {/params/id} in "${template}", found "{${pointer}}".`,
			);
		}
	}

	if (rest.includes("{") || rest.includes("}")) {
		throw new Error(`Expected matching braces in "${template}".`);
	}

	return pointers;
};

const read = (value: unknown, segment: string): unknown =>
	typeof value === "object" && value !== null && Object.hasOwn(value, segment)
		? // SAFETY: the property exists on this object.
			(value as Record<string, unknown>)[segment]
		: undefined;

/**
 * Writes the sentence of a `describe` template with values from the input. A
 * value that is missing is written as `?`.
 *
 * @example
 * fillTemplate("Delete note {/params/id}", { params: { id: "7" } }); // "Delete note 7"
 */
export const fillTemplate = (template: string, input: unknown): string =>
	template.replaceAll(PLACEHOLDER, (_match, pointer: string) => {
		const value = toSegments(pointer).reduce(read, input);

		if (value === undefined) {
			return "?";
		}

		return typeof value === "string" ? value : JSON.stringify(value);
	});

export interface AgentApprovalConfig {
	/** The 202 body that holds what waits for approval. */
	readonly body: AnySchema;
	readonly description?: string;
	/** How a client reads the proposal again, to wait for the decision. */
	readonly follow?: ApprovalFollow;
}

/** The answer given when a person must approve an agent's action. Made with {@link defineAgentApproval}. */
export interface AgentApproval<
	Config extends AgentApprovalConfig = AgentApprovalConfig,
> {
	readonly "~definedBy": "defineAgentApproval";
	readonly def: Config;
}

/**
 * Declares, once for an API, the 202 answer of an action that waits for a
 * person. It is added to every endpoint that agents may use to write.
 *
 * @throws {Error} When `follow` does not fit the body, as far as its JSON Schema shows.
 * @example
 * defineAgentApproval({
 *   body: proposalSchema,
 *   follow: { approved: "approved", operation: "operation_url", pending: "pending", status: "status" },
 * })
 */
export const defineAgentApproval = <const Config extends AgentApprovalConfig>(
	config: Config &
		NoUnknownKeys<Config, keyof AgentApprovalConfig> &
		(Config extends { readonly follow: infer Follow }
			? { readonly follow: NoUnknownKeys<Follow, keyof ApprovalFollow> }
			: unknown),
): AgentApproval<Config> => {
	checkKeys(
		config,
		{ body: true, description: true, follow: true },
		"defineAgentApproval",
	);
	checkKeys(
		config.follow,
		{ approved: true, operation: true, pending: true, status: true },
		"`follow` of defineAgentApproval",
	);

	if (config.follow) {
		checkApprovalFollow(config.body, config.follow);
	}

	return { "~definedBy": "defineAgentApproval", def: config };
};

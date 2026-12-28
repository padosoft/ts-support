import type { AnySchema, EndpointDetails } from "@padosoft/openapi";
import {
	isQuery,
	resolveReference,
	toJsonSchema,
} from "@padosoft/openapi/internal";

import type { Finding } from "../findings";
import { requireContract } from "../settings";
import type { EndpointContext } from "./context";

const checkAgentEffect = ({
	endpoint: { agent, method },
	report,
}: EndpointContext): Finding[] => {
	if (!agent.expose || (agent.effect === "read") === (method === "GET")) {
		return [];
	}
	return [
		report({
			code: "agent_effect_mismatch",
			fix: 'Use "read" for GET endpoints only, "propose" or "write" for the others.',
			keys: ["effect", "agent"],
			message: `A ${method} endpoint has agent effect "${agent.effect}".`,
			severity: "error",
		}),
	];
};

const checkQueryArrays = ({
	config: { converters },
	endpoint: { request },
	report,
}: EndpointContext): Finding[] => {
	const { query } = request;
	if (!query) {
		return [];
	}
	const { arrays, schema }: { arrays: readonly string[]; schema: AnySchema } =
		isQuery(query) ? query.def : { arrays: [], schema: query };
	const { properties } = resolveReference(
		toJsonSchema(schema, "input", converters),
	);
	return Object.entries(properties ?? {})
		.filter(([name, property]) => {
			const { type }: { type?: unknown } = property ?? {};
			return type === "array" && !arrays.includes(name);
		})
		.map(([name]) =>
			report({
				code: "query_array_not_declared",
				fix: `Wrap the schema: defineQuery(schema, { arrays: ["${name}"] }).`,
				keys: [name, "query"],
				message: `The query parameter "${name}" is a list, but it is not declared as one.`,
				severity: "error",
			}),
		);
};

const checkDeclaredScopes = ({
	config,
	endpoint: { scopes },
	report,
}: EndpointContext): Finding[] => {
	const declared = requireContract(config).def.scopes ?? {};
	return scopes
		.filter((scope) => !Object.hasOwn(declared, scope))
		.map((scope) =>
			report({
				code: "undeclared_scope",
				fix: "Add it to the scopes of defineApi, with its meaning.",
				keys: ["scopes"],
				message: `The scope "${scope}" is not declared.`,
				severity: "error",
			}),
		);
};

const CREATING =
	/^(?:add|create|generate|import|publish|run|send|start|upload)(?![a-z])/u;

const creates = ({
	declaredResponse,
	name,
	operation,
}: EndpointDetails): boolean =>
	operation !== undefined ||
	declaredResponse[201] !== undefined ||
	declaredResponse[202] !== undefined ||
	CREATING.test(name);

const checkSafety = ({ endpoint, report }: EndpointContext): Finding[] => {
	const { agent, concurrency, conventions, idempotency, method, scopes } =
		endpoint;
	const findings: Finding[] = [];
	const scopeRule = conventions?.def.scopes;
	// A public endpoint needs none, and `actors` says who may call by itself.
	const open = endpoint.access === "public" || endpoint.actors !== undefined;
	if (conventions && scopeRule !== "optional" && scopes.length === 0 && !open) {
		findings.push(
			report({
				code: "missing_scopes",
				fix: 'Add `scopes: ["<thing>:<action>"]` and its meaning in defineApi, or name `actors`. Only when anybody may call it: `access: "public"`. A new permission and a public endpoint need a person\'s yes.',
				message: "The endpoint needs no scope.",
				severity: scopeRule === "required" ? "error" : "warning",
			}),
		);
	}
	// A public endpoint and a stream take no `idempotency`, so none is asked for.
	if (
		method === "POST" &&
		!idempotency &&
		endpoint.access !== "public" &&
		endpoint.stream === undefined &&
		!(agent.expose && agent.effect === "read") &&
		creates(endpoint)
	) {
		findings.push(
			report({
				code: "missing_idempotency",
				fix: 'Add `idempotency: "required"`.',
				keys: ["method"],
				message: "A POST that creates or starts something can act twice.",
			}),
		);
	}
	if ((method === "PATCH" || method === "DELETE") && !concurrency) {
		findings.push(
			report({
				code: "missing_concurrency",
				fix: 'Add `concurrency: "if_match"`, and an `etag` header to the success response of PATCH.',
				keys: ["method"],
				message: `A ${method} based on an old version is not refused.`,
			}),
		);
	}
	return findings;
};

/** Checks the agent effect, query lists, scopes and retry and edit safety. */
export const checkBasics = (context: EndpointContext): Finding[] => [
	...checkDeclaredScopes(context),
	...checkAgentEffect(context),
	...checkQueryArrays(context),
	...checkSafety(context),
];

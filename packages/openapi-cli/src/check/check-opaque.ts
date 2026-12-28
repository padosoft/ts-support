import type { AnySchema } from "@padosoft/openapi";
import { isBinary, isQuery } from "@padosoft/openapi/internal";

import type { Finding } from "../findings";
import { hasPhpTarget } from "../settings";
import type { EndpointContext } from "./context";

/**
 * With a PHP target, reports the custom rules of the input that PHP would not
 * check, unless the endpoint names them in `serverRules`.
 */
export const checkOpaqueRules = async (
	{ config, endpoint, report }: EndpointContext,
	serverRules: readonly string[],
): Promise<Finding[]> => {
	if (!hasPhpTarget(config)) {
		return [];
	}
	const { body, cookies, headers, params, query } = endpoint.request;
	const parts: [string, AnySchema | undefined][] = [
		["params", params],
		["query", query && isQuery(query) ? query.def.schema : query],
		["headers", headers],
		["cookies", cookies],
		["body", body && !isBinary(body) ? body : undefined],
	];
	const findings: Finding[] = [];
	for (const [part, schema] of parts) {
		if (!schema) {
			continue;
		}
		const { vendor } = schema["~standard"];
		let adapter = config.adapters?.find((found) => found.vendor === vendor);
		if (!adapter && vendor === "zod") {
			// Loaded only when needed, so that projects without Zod do not need it.
			adapter = (await import("@padosoft/openapi/validation/zod")).zodAdapter;
		}
		if (!adapter) {
			findings.push(
				report({
					code: "opaque_rules_unchecked",
					fix: "Give a SchemaAdapter for this library in `adapters`.",
					keys: [part],
					message: `Custom rules of the ${vendor} schema of ${part} cannot be checked for PHP.`,
					severity: "warning",
				}),
			);
			continue;
		}
		for (const { kind, pointer } of adapter.findOpaqueRules(schema)) {
			const full = `/${part}${pointer === "/" ? "" : pointer}`;
			if (!serverRules.includes(full)) {
				findings.push(
					report({
						code: "opaque_rule",
						fix: `Use a rule that JSON Schema has, or add "${full}" to \`serverRules\` and implement it in PHP.`,
						keys: [pointer.split("/").at(-1) || part],
						message: `PHP would not check the ${kind} rule at ${full}.`,
						severity: "error",
					}),
				);
			}
		}
	}
	return findings;
};

import type { AnySchema, JsonSchema, SchemaDirection } from "@padosoft/openapi";
import { isBinary, toJsonSchema } from "@padosoft/openapi/internal";

import type { Finding } from "../findings";
import type { EndpointContext } from "./context";

/**
 * Text to compare two schemas. Libraries may close objects only in the output
 * direction, because parsing removes unknown fields: that is not a difference.
 */
const toComparable = (schema: JsonSchema): string =>
	JSON.stringify(schema, (key, value: unknown) =>
		key === "additionalProperties" && value === false ? undefined : value,
	);

/**
 * Finds responses whose value changes between the handler and the client. The
 * types of the client come from the schema, so they are true only when the
 * schema describes plain JSON and parsing does not turn it into something else.
 */
export const checkResponseSchemas = ({
	config: { converters },
	endpoint: { declaredResponse: response },
	report,
}: EndpointContext): Finding[] => {
	const findings: Finding[] = [];

	for (const [status, { body }] of Object.entries(response)) {
		if (!body || isBinary(body)) {
			continue;
		}

		const describe = (schema: AnySchema, direction: SchemaDirection): string =>
			toComparable(toJsonSchema(schema, direction, converters));

		try {
			if (describe(body, "input") !== describe(body, "output")) {
				findings.push(
					report({
						code: "response_shape_changes",
						fix: "Remove defaults and transforms from the response schema, and let the handler reply with the final value.",
						keys: ["responses"],
						message: `The schema of response ${status} accepts one shape and returns another.`,
						severity: "error",
					}),
				);
			}
		} catch (error) {
			findings.push(
				report({
					code: "response_not_plain_json",
					fix: "Use only JSON values, without transforms: for a date, a string in ISO format. Convert the value in the handler.",
					keys: ["responses"],
					message: `The schema of response ${status} is not plain JSON: ${error instanceof Error ? error.message : String(error)}.`,
					severity: "error",
				}),
			);
		}
	}

	return findings;
};

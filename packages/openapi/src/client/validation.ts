import type { AnySchema, Contract } from "../internal";
import { isBinary, isQuery, listEndpoints, validateSchema } from "../internal";

import type { ClientValidator } from "./client";

const parse = async (
	where: string,
	schema: AnySchema,
	value: unknown,
): Promise<unknown> => {
	const result = await validateSchema(schema, value);

	if (result.issues) {
		throw new Error(
			`${where} does not match the contract: ${JSON.stringify(result.issues)}`,
		);
	}

	return result.value;
};

/**
 * Checks what the client sends and receives. It imports the schemas, so use it
 * in development, in tests, or where the API is not trusted.
 *
 * @param contract - The contract the client was generated from.
 * @param mode - `response` checks answers only, `both` checks requests too.
 */
export const createValidator = (
	contract: Contract,
	mode: "both" | "response",
): ClientValidator => {
	const endpoints = new Map(
		listEndpoints(contract).map((endpoint) => [endpoint.id, endpoint]),
	);

	const response: ClientValidator["response"] = async (
		endpointId,
		status,
		body,
	) => {
		const schema = endpoints.get(endpointId)?.response[status]?.body;

		return schema && !isBinary(schema)
			? await parse(`The answer of "${endpointId}"`, schema, body)
			: body;
	};

	const event: ClientValidator["event"] = async (endpointId, name, data) => {
		const schema = endpoints.get(endpointId)?.stream?.def.events[name];

		return schema
			? await parse(`The "${name}" event of "${endpointId}"`, schema, data)
			: data;
	};

	if (mode === "response") {
		return { event, response };
	}

	return {
		event,
		request: async (endpointId, input) => {
			const request = endpoints.get(endpointId)?.request ?? {};

			for (const name of [
				"params",
				"query",
				"headers",
				"cookies",
				"body",
			] as const) {
				const part = request[name];

				if (part && !isBinary(part)) {
					// stops at the first invalid part
					await parse(
						`${name} of "${endpointId}"`,
						isQuery(part) ? part.def.schema : part,
						// The server reads a missing part as empty, but a missing body as no body.
						name === "body" ? input.body : (input[name] ?? {}),
					);
				}
			}
		},
		response,
	};
};

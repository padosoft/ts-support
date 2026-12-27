import type { ApiModel, ModelResponse } from "@padosoft/openapi/model";

import { isRecord, type JsonRecord, toList, toRecord } from "../../json";
import { normalizeSchema } from "./json-schema";
import type { PlacedEndpoint } from "./layout";

const same = (left: unknown, right: unknown): boolean =>
	JSON.stringify(normalizeSchema(left)) ===
	JSON.stringify(normalizeSchema(right));

const withoutDefinitions = (schema: unknown): JsonRecord => {
	const { $defs: _definitions, ...rest } = toRecord(schema);
	return rest;
};

/**
 * The 202 answer without the proposal that agents get, which the runtime
 * describes apart. `undefined` when the proposal was all there was.
 */
const ownAccepted = (
	response: ModelResponse,
	proposal: unknown,
): ModelResponse | undefined => {
	if (response.body?.kind !== "json") {
		return response;
	}
	const { schema } = response.body;
	if (same(schema, proposal)) {
		return undefined;
	}
	const options = toList(schema["anyOf"]);
	const [own, other] = options;
	if (
		options.length !== 2 ||
		!isRecord(own) ||
		JSON.stringify(withoutDefinitions(normalizeSchema(other))) !==
			JSON.stringify(withoutDefinitions(normalizeSchema(proposal)))
	) {
		return response;
	}
	const { $defs: definitions } = schema;
	return {
		...response,
		body: {
			kind: "json",
			schema: { ...own, ...(definitions ? { $defs: definitions } : undefined) },
		},
	};
};

/** The answers a handler can give. */
export const handlerResponses = (
	{ endpoint }: PlacedEndpoint,
	{ agentApproval }: ApiModel,
): readonly ModelResponse[] =>
	endpoint.responses.flatMap((response) => {
		if (!(endpoint.approval && agentApproval && response.status === 202)) {
			return [response];
		}
		const own = ownAccepted(response, agentApproval.schema);
		return own ? [own] : [];
	});

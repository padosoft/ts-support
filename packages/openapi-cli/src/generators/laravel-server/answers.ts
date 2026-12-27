import type { ModelResponse } from "@padosoft/openapi/model";

import { type JsonRecord, toList, toRecord } from "../../json";
import type { Answered, Context } from "./context";
import type { PlacedEndpoint } from "./layout";
import { handlerResponses } from "./responses";

const headersOf = ({ headers }: ModelResponse): Answered["headers"] => {
	const required = new Set(toList(toRecord(headers)["required"]));
	return Object.keys(toRecord(toRecord(headers)["properties"])).map((name) => [
		name,
		required.has(name),
	]);
};

/**
 * The schema of long work: one file for all, when every operation of the API
 * looks the same.
 */
const operationFile = (
	{ registry, schemas }: Context,
	schema: JsonRecord,
	fallback: string,
): string => {
	const added = registry.add(schema, "output", "Operation");
	const wanted = registry.get("Operation.json") ? fallback : "Operation.json";
	const first = schemas.contents().find(([file]) => file === wanted);
	const differs =
		first !== undefined &&
		JSON.stringify(Object.entries(JSON.parse(first[1])).slice(2)) !==
			JSON.stringify(Object.entries(added));
	return schemas.use(added, differs ? fallback : wanted);
};

/** Schema files and types of the answers of an endpoint. */
export const buildAnswers = (
	context: Context,
	placed: PlacedEndpoint,
	namespace: string,
): readonly Answered[] => {
	const { classes, model, registry, schemas } = context;
	const { endpoint, name } = placed;
	const responses = handlerResponses(placed, model);
	const inline = responses.filter(
		({ body, status }) =>
			body?.kind === "json" && !(endpoint.operation && status === 202),
	).length;

	return responses.map((response): Answered => {
		const { body, status } = response;
		const headers = headersOf(response);
		if (body?.kind !== "json") {
			return { file: null, headers, status };
		}
		const fallback = `${endpoint.id}.${status}.json`;
		if (endpoint.operation && status === 202) {
			return {
				body: "operation",
				file: operationFile(context, body.schema, fallback),
				headers,
				status,
			};
		}
		const suffix = inline > 1 ? `Response${status}` : "Response";
		const added = registry.add(body.schema, "output", `${name}${suffix}`);
		return {
			body: classes.typeOf(added, {
				name: `${name}${suffix}`,
				namespace,
				side: "response",
			}),
			file: schemas.use(added, fallback),
			headers,
			status,
		};
	});
};

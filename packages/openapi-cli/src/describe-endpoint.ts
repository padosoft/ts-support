import type { JsonSchema } from "@padosoft/openapi";
import { resolveReference } from "@padosoft/openapi/internal";
import { createSample } from "@padosoft/openapi/mock";
import type { ModelRequest } from "@padosoft/openapi/model";

/** One field that an endpoint takes. */
export interface InputField {
	readonly description: string | undefined;
	/** Dotted path in the input: `query.status`. */
	readonly path: string;
	readonly required: boolean;
}

/** What an endpoint takes, for docs and signatures. */
export interface EndpointInputDescription {
	/** False when the endpoint takes nothing. */
	readonly accepts: boolean;
	/** A valid input with only what is required. */
	readonly example: Readonly<Record<string, unknown>>;
	readonly fields: readonly InputField[];
	/** False when every part can be left out. */
	readonly required: boolean;
}

const isRecord = (value: unknown): value is JsonSchema =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const listParts = ({
	body,
	cookies,
	headers,
	params,
	query,
}: ModelRequest): [string, JsonSchema][] => {
	const parts: [string, JsonSchema | undefined][] = [
		["params", params],
		["query", query?.schema],
		["headers", headers],
		["cookies", cookies],
		["body", body?.kind === "json" ? body.schema : undefined],
	];
	return parts.filter(
		(part): part is [string, JsonSchema] => part[1] !== undefined,
	);
};

/** Reads what an endpoint accepts from the model, for docs and signatures. */
export const describeInput = (
	request: ModelRequest,
): EndpointInputDescription => {
	const fields: InputField[] = [];
	const example: Record<string, unknown> = {};
	const { body } = request;
	let required = false;
	if (body?.kind === "binary") {
		required = true;
		fields.push({
			description: body.contentTypes.join(", "),
			path: "body",
			required,
		});
	}
	for (const [name, schema] of listParts(request)) {
		const { properties, required: requiredNames } = resolveReference(schema);
		const names = Array.isArray(requiredNames) ? requiredNames : [];
		for (const [key, property] of Object.entries(
			isRecord(properties) ? properties : {},
		)) {
			const description = isRecord(property)
				? property["description"]
				: undefined;
			fields.push({
				description: typeof description === "string" ? description : undefined,
				path: `${name}.${key}`,
				required: names.includes(key),
			});
		}
		if (
			name === "body" && body?.kind === "json"
				? body.required
				: names.length > 0
		) {
			required = true;
			example[name] = createSample(schema, false);
		}
	}
	return {
		accepts: Object.keys(request).length > 0,
		example,
		fields,
		required,
	};
};

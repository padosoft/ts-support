import { isRecord, toRecord } from "../../json";
import type { Field } from "./classes";
import type { Context } from "./context";
import { splitNullable, typesOf } from "./json-schema";
import type { PlacedEndpoint } from "./layout";
import { studly } from "./names";

export interface BuiltRequest {
	readonly bodyRequired: boolean;
	readonly input: readonly Field[];
	readonly schemas: Readonly<
		Partial<Record<"body" | "headers" | "params" | "query", string>>
	>;
}

/** Schemas, files and input fields of everything an endpoint accepts. */
export const buildRequest = (
	{ classes, registry, report, schemas }: Context,
	{ endpoint, name }: PlacedEndpoint,
	namespace: string,
): BuiltRequest => {
	const { body, headers, params, query } = endpoint.request;
	const files: Partial<
		Record<"body" | "headers" | "params" | "query", string>
	> = {};
	const input: Field[] = [];
	const bodyRequired = body?.kind === "json" && body.required;
	const parts = [
		["params", params],
		["query", query?.schema],
		["headers", headers],
		["body", body?.kind === "json" ? body.schema : undefined],
	] as const;
	for (const [part, schema] of parts) {
		if (schema === undefined) {
			continue;
		}
		let added = registry.add(schema, "input", `${name}${studly(part)}`);
		// Every request carries other headers, so their object stays open.
		if (part === "headers" && added["additionalProperties"] === false) {
			const { additionalProperties: _closed, ...open } = added;
			added = open;
		}
		files[part] = schemas.use(added, `${endpoint.id}.${part}.json`);
		const optional = part === "body" && !bodyRequired;
		input.push({
			name: part,
			optional,
			type: classes.typeOf(added, {
				name: `${name}${studly(part)}`,
				namespace,
				side: "request",
			}),
			wire: part,
		});
		if (part === "query") {
			const shared = registry.get(String(added["$ref"] ?? ""));
			const properties = toRecord((shared?.schema ?? added)["properties"]);
			for (const [field, property] of Object.entries(properties)) {
				const inner = isRecord(property) ? splitNullable(property).schema : {};
				const target =
					typeof inner["$ref"] === "string"
						? (registry.get(inner["$ref"])?.schema ?? inner)
						: inner;
				if (typesOf(target).includes("object")) {
					report(
						"unsupported_by_php",
						`The query parameter "${field}" of ${endpoint.id} is an object.`,
						"Make each field of the object its own query parameter.",
						{ endpoint: endpoint.id },
					);
				}
			}
		}
	}
	return { bodyRequired, input, schemas: files };
};

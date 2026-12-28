import type { AnySchema } from "@padosoft/openapi";
import {
	isBinary,
	isQuery,
	paginationFields,
	resolveReference,
	toJsonSchema,
} from "@padosoft/openapi/internal";

import type { Finding } from "../findings";
import type { EndpointContext } from "./context";

const isCount = (type: unknown): boolean =>
	type === "integer" || type === "number";

/** Checks that a paged endpoint really has the fields that its pagination names. */
export const checkPagination = ({
	config: { converters },
	endpoint: { pagination, request, response },
	report,
}: EndpointContext): Finding[] => {
	if (!pagination) {
		return [];
	}
	const { query } = request;
	const body = response[200]?.body;
	const propertiesOf = (
		schema: AnySchema | undefined,
		direction: "input" | "output",
	): Map<string, unknown> => {
		if (!schema) {
			return new Map();
		}
		const { properties } = resolveReference(
			toJsonSchema(schema, direction, converters),
		);
		return new Map(Object.entries(properties ?? {}));
	};
	const typeOf = (
		schema: AnySchema | undefined,
		direction: "input" | "output",
		name: string,
	): unknown => {
		const property = propertiesOf(schema, direction).get(name);
		const { type }: { type?: unknown } = property ?? {};
		return type;
	};
	const has = (
		schema: AnySchema | undefined,
		direction: "input" | "output",
		name: string,
	): boolean => propertiesOf(schema, direction).has(name);
	const querySchema = query && isQuery(query) ? query.def.schema : query;
	const bodySchema = body && !isBinary(body) ? body : undefined;
	const names = paginationFields(pagination.def);
	const count = (name: string): string[] =>
		isCount(typeOf(querySchema, "input", name))
			? []
			: [`the number "${name}" in the query`];
	const list =
		typeOf(bodySchema, "output", names.items) === "array"
			? []
			: [`the list "${names.items}" in response 200`];
	const missing = count(names.limit);
	if (names.style === "offset") {
		missing.push(...count(names.offset), ...list);
		if (!isCount(typeOf(bodySchema, "output", names.total))) {
			missing.push(`the number "${names.total}" in response 200`);
		}
	} else {
		if (!has(querySchema, "input", names.cursor)) {
			missing.push(`the text "${names.cursor}" in the query`);
		}
		missing.push(...list);
		if (!has(bodySchema, "output", names.next)) {
			missing.push(`the field "${names.next}" in response 200`);
		}
	}
	return missing.map((field) =>
		report({
			code: "missing_page_field",
			fix: "Add it to the schema, or correct definePagination.",
			keys: ["pagination"],
			message: `A paged endpoint needs ${field}.`,
			severity: "error",
		}),
	);
};

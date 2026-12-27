import type {
	EndpointDetails,
	JsonSchema,
	JsonSchemaConverters,
} from "../internal";
import { isBinary, isQuery, toJsonSchema } from "../internal";

import type { ServerOptions } from "./options";

/** Refuses a server that lacks what its definition needs, before any request. */
export const checkPorts = <Context, Env>(
	endpoint: EndpointDetails,
	{
		converters,
		idempotencyStore,
		policy,
		resolveActor,
	}: ServerOptions<Context, Env>,
): void => {
	const need = (present: unknown, option: string, field: string): void => {
		if (!present) {
			throw new Error(
				`Expected the option "${option}", because "${endpoint.id}" has ${field}.`,
			);
		}
	};

	if (endpoint.actors) {
		need(resolveActor, "resolveActor", "`actors`");
	}

	if (endpoint.idempotency) {
		need(idempotencyStore, "idempotencyStore", "`idempotency`");
		need(resolveActor, "resolveActor", "`idempotency`");
	}

	if (endpoint.approval) {
		need(policy, "policy", "an agent approval");
		need(resolveActor, "resolveActor", "an agent approval");
	}

	if (endpoint.concurrency && endpoint.method !== "DELETE") {
		const hasEtag = Object.entries(endpoint.declaredResponse).some(
			([status, { headers }]) =>
				Number(status) < 300 &&
				headers !== undefined &&
				Object.keys(
					toJsonSchema(headers, "output", converters)["properties"] ?? {},
				).some((name) => name.toLowerCase() === "etag"),
		);

		if (!hasEtag) {
			throw new Error(
				`Expected a response of "${endpoint.id}" to declare an ETag header, because it has \`concurrency\`.`,
			);
		}
	}
};

/** The headers and cookies an endpoint declares, which are part of a request. */
export interface DeclaredNames {
	readonly cookies: readonly string[];
	readonly headers: readonly string[];
}

const isSchema = (value: unknown): value is JsonSchema =>
	typeof value === "object" && value !== null;

/**
 * Every name a schema can declare, through `$ref`, `anyOf`, `oneOf` and
 * `allOf`. `undefined` when some part takes names that it does not declare.
 */
const readNames = (
	schema: unknown,
	definitions: JsonSchema,
	seen: ReadonlySet<string> = new Set(),
): readonly string[] | undefined => {
	if (!isSchema(schema)) {
		return undefined;
	}

	const { $ref: reference, properties, type } = schema;

	if (typeof reference === "string") {
		// A schema that contains itself adds no name the second time.
		return seen.has(reference)
			? []
			: readNames(
					definitions[reference.replace("#/$defs/", "")],
					definitions,
					new Set([...seen, reference]),
				);
	}

	if (type === "null") {
		return [];
	}

	const own = isSchema(properties) ? Object.keys(properties) : undefined;
	const read = (branch: unknown) => readNames(branch, definitions, seen);
	const combined: string[] = [];
	let known = own !== undefined;

	for (const key of ["allOf", "anyOf", "oneOf"] as const) {
		const branches = schema[key];

		if (!Array.isArray(branches)) {
			continue;
		}

		const found = branches.map(read);

		// Of `allOf`, one part that names its fields is enough, unless another
		// takes any name. Each alternative has to name its own.
		const enough =
			key === "allOf"
				? found.some((names) => names !== undefined) &&
					!branches.some(takesAnyName)
				: found.every((names) => names !== undefined);

		if (!(enough || own)) {
			return undefined;
		}

		known = true;
		combined.push(...found.flatMap((names) => names ?? []));
	}

	return known ? [...(own ?? []), ...combined] : undefined;
};

/** A record: it takes names that nobody has written down. */
const takesAnyName = (schema: unknown): boolean =>
	isSchema(schema) &&
	!schema["properties"] &&
	Boolean(schema["additionalProperties"] || schema["patternProperties"]);

/** Sorted, and without the key itself. Needed only with `idempotency`. */
export const listDeclaredNames = (
	{ id, request: { cookies, headers } }: EndpointDetails,
	converters: JsonSchemaConverters | undefined,
): DeclaredNames => {
	const names = (
		location: "cookie" | "header",
		schema: typeof headers,
	): string[] => {
		if (!schema) {
			return [];
		}

		const converted = toJsonSchema(schema, "input", converters);
		const definitions = converted["$defs"];
		const found = readNames(
			converted,
			isSchema(definitions) ? definitions : {},
		);

		if (!found) {
			throw new Error(
				`Expected the ${location} schema of "${id}" to be an object with named fields, because with \`idempotency\` every declared ${location} is part of the request, found ${JSON.stringify(converted)}.`,
			);
		}

		return [...new Set(found)].toSorted();
	};

	return {
		cookies: names("cookie", cookies),
		headers: names("header", headers).filter(
			(name) => name.toLowerCase() !== "idempotency-key",
		),
	};
};

/** Refuses to serve to anyone what is not public, unless the options say to. */
export const checkCallers = <Context, Env>(
	endpoints: readonly EndpointDetails[],
	{ allowAnyCaller, authorize, resolveActor }: ServerOptions<Context, Env>,
): void => {
	if (allowAnyCaller || authorize || resolveActor) {
		return;
	}

	const closed = endpoints.find(({ access }) => access !== "public");

	if (closed) {
		throw new Error(
			`"${closed.id}" is not public, but the server cannot know who calls it. Add the option "resolveActor", or "authorize" to check callers yourself, mark endpoints anyone may use with \`access: "public"\`, or set \`allowAnyCaller: true\` for a server that only this computer or a test can reach.`,
		);
	}
};

export interface StrictSchemas {
	readonly body?: JsonSchema;
	readonly query?: JsonSchema;
}

/** The schemas against which unknown fields are looked for. */
export const toStrictSchemas = (
	{ conventions, request: { body, query } }: EndpointDetails,
	converters: JsonSchemaConverters | undefined,
): StrictSchemas | undefined => {
	if (conventions?.def.unknownFields !== "reject") {
		return undefined;
	}

	return {
		...(body && !isBinary(body)
			? { body: toJsonSchema(body, "input", converters, true) }
			: undefined),
		...(query
			? {
					query: toJsonSchema(
						isQuery(query) ? query.def.schema : query,
						"input",
						converters,
						true,
					),
				}
			: undefined),
	};
};

import type { ModelEndpoint } from "@padosoft/openapi/model";

import { describeInput } from "../describe-endpoint";
import { toKebabCase } from "../names";
import { listOptionTypes, toPagesName, writePageFields } from "./client-class";
import type { GroupNode } from "./group-tree";
import type { ClientTarget } from "./target";
import { comment } from "./text";

/** Name of the queries file of a group: `books-queries`. */
export const toQueriesFile = (groupIds: readonly string[]): string =>
	`${groupIds.map(toKebabCase).join("-")}-queries`;

const toQueriesName = (groupIds: readonly string[]): string =>
	`${groupIds.map((id, index) => (index === 0 ? id : `${id.charAt(0).toUpperCase()}${id.slice(1)}`)).join("")}Queries`;

/**
 * The endpoints that get query options. Streams are read with \`for await\`, and
 * a query has no place for the ETag that a read with \`concurrency\` would need.
 */
export const listQueryable = (
	endpoints: readonly ModelEndpoint[],
): readonly ModelEndpoint[] =>
	endpoints.filter(
		({ concurrency, method, pagination, stream }) =>
			!(stream || (concurrency && (method === "GET" || pagination))),
	);

/** Options for infinite queries, for the paginated endpoints of a group. */
const writePageQueries = (
	group: GroupNode,
	endpoints: readonly ModelEndpoint[],
	{ clientName, contractImport }: ClientTarget,
): string => {
	if (endpoints.length === 0) {
		return "";
	}
	const base = group.ids.map((id) => `"${id}"`).join(", ");
	const access = `client.${group.ids.join(".")}`;
	const entries = endpoints.map((endpoint) => {
		const { required } = describeInput(endpoint.request);
		return `	${comment(`${endpoint.summary}. Use with \`useInfiniteQuery\`.`)}
	${endpoint.name}: (client: ${clientName}, input: EndpointInput<typeof ${contractImport.name}, "${endpoint.id}">${required ? "" : " = {}"}) => ({
		...infinitePages(${toPagesName(endpoint)}, input, (next, options) => ${access}.${endpoint.name}(next, options)),
		queryKey: [${base}, "${endpoint.name}", "pages", input] as const,
	}),`;
	});
	return `
${comment(`Infinite queries for: ${group.description}`)}
export const ${toQueriesName(group.ids).replace(/Queries$/u, "PageQueries")} = {
${entries.join("\n")}
} as const;
`;
};

/** Writes the TanStack Query keys and options of one group. */
export const writeGroupQueries = (
	group: GroupNode,
	target: ClientTarget,
): string => {
	const { clientName, contractImport } = target;
	const { module, name } = contractImport;
	const base = group.ids.map((id) => `"${id}"`).join(", ");
	const endpoints = listQueryable(group.endpoints);
	const paged = endpoints.filter(({ pagination }) => pagination);
	const isQuery = endpoints.some(({ method }) => method === "GET");
	const isMutation = endpoints.some(({ method }) => method !== "GET");
	// A mutation that needs the ETag takes it with its variables.
	const conditional = endpoints.filter(({ concurrency }) => concurrency);
	const optionTypes = [
		...new Set(conditional.flatMap(listOptionTypes).toSorted()),
	];
	const access = `client.${group.ids.join(".")}`;
	const entries = endpoints.map((endpoint) => {
		const input = `input: EndpointInput<typeof ${name}, "${endpoint.id}">`;
		const { accepts, required } = describeInput(endpoint.request);
		if (endpoint.concurrency) {
			const options = `{ options: ${listOptionTypes(endpoint).join(" & ")} }`;
			const variables = accepts
				? `{ options, ...input }: EndpointInput<typeof ${name}, "${endpoint.id}"> & ${options}`
				: `{ options }: ${options}`;
			return `	${comment(`${endpoint.summary}. Use with \`useMutation\`, giving the ETag in \`options.ifMatch\`.`)}
	${endpoint.name}: (client: ${clientName}) =>
		mutationOptions({
			mutationFn: async (${variables}) => await ${access}.${endpoint.name}(${accepts ? "input, " : ""}options),
			mutationKey: [${base}, "${endpoint.name}"],
		}),`;
		}
		if (endpoint.method !== "GET") {
			return `	${comment(`${endpoint.summary}. Use with \`useMutation\`.`)}
	${endpoint.name}: (client: ${clientName}) =>
		mutationOptions({
			mutationFn: async (${accepts ? input : ""}) => await ${access}.${endpoint.name}(${accepts ? "input" : ""}),
			mutationKey: [${base}, "${endpoint.name}"],
		}),`;
		}
		return `	${comment(`${endpoint.summary}. Use with \`useQuery\`.`)}
	${endpoint.name}: (client: ${clientName}${accepts ? `, ${input}${required ? "" : " = {}"}` : ""}) =>
		queryOptions({
			queryFn: async ({ signal }) => await ${access}.${endpoint.name}(${accepts ? "input, " : ""}{ signal }),
			queryKey: [${base}, "${endpoint.name}"${accepts ? ", input" : ""}],
		}),`;
	});
	const acceptsInput = endpoints.some(
		(endpoint) => describeInput(endpoint.request).accepts,
	);
	const imports = [
		isMutation ? "mutationOptions" : "",
		isQuery ? "queryOptions" : "",
	]
		.filter(Boolean)
		.join(", ");
	const clientImports = [
		optionTypes.length > 0
			? `import type { ${optionTypes.join(", ")} } from "@padosoft/openapi/client";\n`
			: "",
		paged.length > 0
			? `import { infinitePages } from "@padosoft/openapi/client/infinite";
import type { PageFields } from "@padosoft/openapi/client/pages";
`
			: "",
	].join("");
	return `// Generated by \`openapi generate\`. Do not edit: change the contract instead.
${
	acceptsInput
		? `import type { EndpointInput } from "@padosoft/openapi";
`
		: ""
}${clientImports}import { ${imports} } from "@tanstack/react-query";
${acceptsInput ? `import type { ${name} } from ${JSON.stringify(module)};\n` : ""}import type { ${clientName} } from "./api-client";
${paged.map((endpoint) => `\n${writePageFields(endpoint)}`).join("")}
${comment(`Query keys and options for: ${group.description}`)}
export const ${toQueriesName(group.ids)} = {
	/** Matches every query of this group, to invalidate them together. */
	all: [${base}],
${entries.join("\n")}
} as const;
${writePageQueries(group, paged, target)}`;
};

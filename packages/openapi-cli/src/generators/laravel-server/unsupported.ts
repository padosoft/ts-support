import type { ModelEndpoint } from "@padosoft/openapi/model";

import { isRecord, type JsonRecord, toList, toRecord } from "../../json";
import type { Report } from "./classes";
import { listSchemas } from "./json-schema";
import type { PlacedEndpoint } from "./layout";

/** Regular expression syntax of JavaScript that PCRE reads otherwise or refuses. */
const JAVASCRIPT_ONLY = /\\u|\[\^?\]|\\k</u;

/** True when the `pattern` of a schema means something else to PHP. */
export const hasForeignPattern = ({ pattern }: JsonRecord): boolean =>
	typeof pattern === "string" && JAVASCRIPT_ONLY.test(pattern);

const requestSchemas = ({ request }: ModelEndpoint): unknown[] => [
	request.params,
	request.query?.schema,
	request.headers,
	request.body?.kind === "json" ? request.body.schema : undefined,
];

/** Features of the endpoint that the Laravel runtime cannot serve. */
const checkFeatures = ({ endpoint }: PlacedEndpoint, report: Report): void => {
	const { id, pagination, request, responses, stream } = endpoint;
	const unsupported = (message: string, fix: string): void =>
		report("unsupported_by_php", `${id}: ${message}`, fix, { endpoint: id });
	if (stream) {
		unsupported("Laravel serves no streams.", "Return pages, or an operation.");
	}
	if (request.body?.kind === "binary") {
		unsupported(
			"the body is a file.",
			"Send JSON, or take the file elsewhere.",
		);
	}
	if (responses.some(({ body }) => body?.kind === "binary")) {
		unsupported(
			"the answer is a file.",
			"Answer with the address of the file.",
		);
	}
	if (request.cookies || responses.some(({ cookies }) => cookies)) {
		unsupported("cookies are not read or set.", "Use headers or the body.");
	}
	if (pagination && !("style" in pagination && pagination.style === "cursor")) {
		unsupported("offset pages are not served.", "Use cursor pages.");
	}
	const schemas = requestSchemas(endpoint).flatMap((schema) => {
		if (!isRecord(schema)) {
			return [];
		}
		const definitions = schema["$defs"];
		return [
			schema,
			...(isRecord(definitions) ? Object.values(definitions) : []),
		].flatMap(listSchemas);
	});
	// Objects are closed one by one, so each side would refuse the other's fields.
	const joinsObjects = ({ allOf }: JsonRecord): boolean =>
		toList(allOf)
			.map(toRecord)
			.some((side) => side["$ref"] !== undefined || side["type"] === "object");
	if (schemas.some(joinsObjects)) {
		unsupported(
			"an intersection in a request would refuse the fields of its other side.",
			"Write the fields in one object.",
		);
	}
	if (schemas.some(hasForeignPattern)) {
		unsupported(
			"a pattern uses syntax that PHP does not have.",
			"Write the characters themselves, or `\\p{…}`.",
		);
	}
	for (const [, name = ""] of endpoint.path.matchAll(/\{(\w+)\}/gu)) {
		if (/^\d/u.test(name) || name.length > 32) {
			report(
				"reserved_name",
				`${id}: Laravel does not take the path parameter "${name}".`,
				"Use at most 32 characters, with a letter first.",
				{ endpoint: id },
			);
		}
	}
};

const segmentsOf = (path: string): string[] => path.split("/").filter(Boolean);

/** True when one request could reach both paths, which are not the same. */
const overlap = (left: string, right: string): boolean => {
	const first = segmentsOf(left);
	const second = segmentsOf(right);
	let differ = false;
	return (
		first.length === second.length &&
		first.every((segment, index) => {
			const other = second[index] ?? "";
			const open = segment.startsWith("{");
			const otherOpen = other.startsWith("{");
			differ ||= open !== otherOpen;
			return open || otherOpen || segment === other;
		}) &&
		differ
	);
};

/** Route files are loaded in any order, so paths of two of them must not overlap. */
const checkRoutes = (
	placed: readonly PlacedEndpoint[],
	report: Report,
): void => {
	for (const [index, { endpoint, folders }] of placed.entries()) {
		for (const other of placed.slice(index + 1)) {
			if (
				folders[0] !== other.folders[0] &&
				endpoint.method === other.endpoint.method &&
				overlap(endpoint.path, other.endpoint.path)
			) {
				report(
					"unsupported_by_php",
					`${endpoint.id} and ${other.endpoint.id} match the same requests from two route files.`,
					"Put both in one outermost group.",
					{ endpoint: endpoint.id },
				);
			}
		}
	}
};

export const checkUnsupported = (
	placed: readonly PlacedEndpoint[],
	report: Report,
): void => {
	for (const endpoint of placed) {
		checkFeatures(endpoint, report);
	}
	checkRoutes(placed, report);
};

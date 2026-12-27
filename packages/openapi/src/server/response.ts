import type { EndpointDetails } from "../internal";
import {
	isBinary,
	operationSchema,
	paginationFields,
	validateSchema,
} from "../internal";

import type { Reply } from "./handler";
import { type StreamSettings, streamResponse } from "./streams";

/** Adds `Link: rel="next"` when a page of a cursor list has a next one. */
const linkNext = (
	endpoint: EndpointDetails,
	request: Request,
	body: unknown,
	headers: Headers,
): void => {
	const fields = endpoint.pagination
		? paginationFields(endpoint.pagination.def)
		: undefined;

	if (fields?.style !== "cursor" || typeof body !== "object" || !body) {
		return;
	}

	const next = new Map(Object.entries(body)).get(fields.next);

	if (typeof next !== "string" || next === "") {
		return;
	}

	const url = new URL(request.url);
	url.searchParams.set(fields.cursor, next);
	// Only the query: it resolves against the address the caller used, so it can
	// name no other host, and no address behind a proxy is revealed.
	headers.append("link", `<${url.search}>; rel="next"`);
};

/** Turns the reply of a handler into a response that follows the contract. */
export const buildResponse = async (
	endpoint: EndpointDetails,
	reply: Reply,
	request: Request,
	stream: StreamSettings,
): Promise<Response> => {
	const definition = endpoint.response[reply.status];

	if (!definition) {
		throw new Error(
			`Expected a status declared by "${endpoint.id}", found ${reply.status}.`,
		);
	}

	const { headers, status } = reply;

	if (endpoint.stream && status === 200) {
		return streamResponse(endpoint, reply, request, stream);
	}

	const isOperation = endpoint.operation !== undefined && status === 202;

	if (isOperation) {
		if (!headers.has("location")) {
			throw new Error(
				`Expected "${endpoint.id}" to reply with a Location header.`,
			);
		}

		if (!headers.has("retry-after")) {
			headers.set("retry-after", "5");
		}
	}

	if (!definition.body) {
		return new Response(null, { headers, status });
	}

	if (isBinary(definition.body)) {
		if (!(reply.body instanceof Blob)) {
			throw new TypeError(`Expected "${endpoint.id}" to reply with a Blob.`);
		}

		if (!headers.has("content-type")) {
			headers.set(
				"content-type",
				reply.body.type || definition.body.def.contentTypes[0],
			);
		}

		return new Response(reply.body, { headers, status });
	}

	// Parsing the answer also removes fields that are not in the contract.
	const result = await validateSchema(
		isOperation && endpoint.operation
			? operationSchema(endpoint.operation)
			: definition.body,
		reply.body,
	);

	if (result.issues) {
		throw new Error(
			`The answer of "${endpoint.id}" does not match its contract: ${JSON.stringify(result.issues)}`,
		);
	}

	if (status === 200) {
		linkNext(endpoint, request, result.value, headers);
	}

	return Response.json(result.value, { headers, status });
};

/** `Deprecation` (RFC 9745) and `Sunset` (RFC 8594). */
export const addDeprecationHeaders = (
	{ deprecation }: EndpointDetails,
	headers: Headers,
): void => {
	if (!deprecation) {
		return;
	}

	const { since, sunset } = deprecation;
	headers.set("deprecation", `@${Math.floor(Date.parse(since) / 1000)}`);

	if (sunset !== undefined) {
		headers.set("sunset", new Date(sunset).toUTCString());
	}
};

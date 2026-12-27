import type {
	Contract,
	EndpointDetails,
	EndpointId,
	EndpointOutput,
	JsonSchemaConverters,
} from "../internal";
import {
	comparePaths,
	isBinary,
	listEndpoints,
	toJsonSchema,
} from "../internal";

import { withoutBody } from "../server/head";
import { createSample } from "./create-sample";

export interface MockReply {
	readonly body: unknown;
	readonly status: number;
}

/** Builds the mock answer of an endpoint: its first example, or a value made from the schema. */
export const createMockReply = (
	endpoint: EndpointDetails,
	converters?: JsonSchemaConverters,
): MockReply => {
	// The answer written in the definition, not the proposal the toolkit adds.
	const [first] = [
		...Object.entries(endpoint.declaredResponse),
		...Object.entries(endpoint.response),
	].map(([status]) => [status, endpoint.response[Number(status)]] as const);
	if (!first) {
		throw new Error(
			`Expected "${endpoint.id}" to declare a response, found none.`,
		);
	}
	const [status, response] = first;
	const { body, examples } = response ?? {};
	const [example] = examples ?? [];
	if (example) {
		return { body: example.def.value, status: Number(status) };
	}
	if (!body) {
		return { body: undefined, status: Number(status) };
	}
	if (endpoint.stream && Number(status) === 200) {
		const events = Object.entries(endpoint.stream.def.events).map(
			([type, schema], index) =>
				`id: ${index + 1}\nevent: ${type}\ndata: ${JSON.stringify(createSample(toJsonSchema(schema, "output", converters)))}\n\n`,
		);
		return {
			body: new Blob(events, { type: "text/event-stream" }),
			status: 200,
		};
	}
	return {
		body: isBinary(body)
			? new Blob(["mock"], { type: body.def.contentTypes[0] })
			: createSample(toJsonSchema(body, "output", converters)),
		status: Number(status),
	};
};

export interface MockOptions<Api extends Contract> {
	/** Path before every endpoint. */
	readonly basePath?: string;
	readonly converters?: JsonSchemaConverters;
	/** Answers to use in place of the generated ones, by endpoint id. */
	readonly overrides?: {
		readonly [Id in EndpointId<Api>]?: EndpointOutput<Api, Id>;
	};
}

/**
 * Builds a `fetch` that answers every endpoint without a server, for tests,
 * demos and work on the interface before the API exists.
 *
 * @example
 * const api = createApiClient({ baseUrl: "http://mock", fetch: createMockFetch(apiContract) });
 */
export const createMockFetch = <Api extends Contract>(
	contract: Api,
	{ basePath = "", converters, overrides }: MockOptions<Api> = {},
): ((request: Request) => Promise<Response>) => {
	const prefix = basePath.replace(/\/+$/u, "");
	const routes = listEndpoints(contract)
		.map((endpoint) => ({
			endpoint,
			pattern: new RegExp(
				`^${prefix}${endpoint.path === "/" && prefix ? "" : endpoint.path.replaceAll(/\{\w+\}/gu, "[^/]+")}$`,
				"u",
			),
		}))
		.toSorted((left, right) =>
			comparePaths(left.endpoint.path, right.endpoint.path),
		);
	const replacements = new Map<string, unknown>(
		Object.entries(overrides ?? {}),
	);

	return async (request) => {
		const { pathname } = new URL(request.url);
		// `HEAD` answers as `GET` does, without the body; a stream has no such answer.
		const isHead = request.method === "HEAD";
		const method = isHead ? "GET" : request.method;
		const found = routes.find(
			({ endpoint, pattern }) =>
				endpoint.method === method && pattern.test(pathname),
		);
		if (!found) {
			throw new Error(
				`Expected an endpoint of the contract, found ${request.method} ${pathname}.`,
			);
		}
		if (isHead && found.endpoint.stream) {
			return new Response(null, { headers: { allow: "GET" }, status: 405 });
		}
		const reply = createMockReply(found.endpoint, converters);
		const body = replacements.get(found.endpoint.id) ?? reply.body;
		const { status } = reply;
		let response: Response;
		if (body === undefined) {
			response = new Response(null, { status });
		} else {
			response =
				body instanceof Blob
					? new Response(body, { status })
					: Response.json(body, { status });
		}
		return isHead ? await withoutBody(response) : response;
	};
};

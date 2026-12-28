import type {
	AnySchema,
	EndpointDetails,
	JsonSchema,
	ValidationIssue,
} from "../internal";
import {
	builtInErrors,
	ContractError,
	isBinary,
	isQuery,
	toPointer,
	validateSchema,
} from "../internal";

import { findUnknownFields } from "./unknown-fields";

/** How many objects and lists may be inside one another in a JSON body. */
const MAX_JSON_DEPTH = 64;

/** Counted before parsing, so that no later step has to walk a deeper value. */
const isTooDeep = (text: string): boolean => {
	let depth = 0;
	let inText = false;

	for (let index = 0; index < text.length; index += 1) {
		const character = text[index];

		if (inText) {
			if (character === "\\") {
				index += 1;
			} else if (character === '"') {
				inText = false;
			}
		} else if (character === '"') {
			inText = true;
		} else if (character === "{" || character === "[") {
			depth += 1;

			if (depth > MAX_JSON_DEPTH) {
				return true;
			}
		} else if (character === "}" || character === "]") {
			depth -= 1;
		}
	}

	return false;
};

const readQuery = (
	search: URLSearchParams,
	arrays: readonly string[],
): Record<string, unknown> =>
	// Not by assignment: a name such as `__proto__` is a field like any other.
	Object.fromEntries(
		Array.from(new Set(search.keys()), (key) => {
			const values = search.getAll(key);
			return [
				key,
				arrays.includes(key) || values.length > 1 ? values : values[0],
			];
		}),
	);

/** The cookies of a `Cookie` header, by name. */
export const readCookies = (header: string | null): Record<string, string> => {
	const cookies: Record<string, string> = {};

	for (const part of (header ?? "").split(";")) {
		const separator = part.indexOf("=");

		if (separator > 0) {
			const value = part.slice(separator + 1).trim();

			try {
				cookies[part.slice(0, separator).trim()] = decodeURIComponent(value);
			} catch {
				cookies[part.slice(0, separator).trim()] = value;
			}
		}
	}

	return cookies;
};

/** Reads a body, stopping as soon as it passes the limit. */
const readBytes = async (request: Request, maxBytes: number): Promise<Blob> => {
	const tooLarge = () =>
		new ContractError(builtInErrors.payloadTooLarge, {
			detail: `The body is larger than ${maxBytes} bytes.`,
		});

	if (Number(request.headers.get("content-length") ?? 0) > maxBytes) {
		throw tooLarge();
	}

	const chunks: Uint8Array<ArrayBuffer>[] = [];
	let size = 0;
	const reader = (request.body ?? new Blob().stream()).getReader();

	for (;;) {
		// chunks of a stream arrive one after the other
		const { done, value } = await reader.read();

		if (done) {
			break;
		}

		size += value.byteLength;

		if (size > maxBytes) {
			void reader.cancel();
			throw tooLarge();
		}

		chunks.push(value);
	}

	return new Blob(chunks, { type: request.headers.get("content-type") ?? "" });
};

const readBody = async (
	request: Request,
	body: NonNullable<EndpointDetails["request"]["body"]>,
	maxJsonBytes: number,
	accepted: readonly string[],
): Promise<unknown> => {
	const contentType =
		(request.headers.get("content-type") ?? "")
			.split(";")[0]
			?.trim()
			.toLowerCase() ?? "";

	// No body at all: the schema decides whether it may be left out.
	if (!(isBinary(body) || contentType || request.body)) {
		return undefined;
	}

	if (!accepted.some((type) => type.toLowerCase() === contentType)) {
		throw new ContractError(builtInErrors.unsupportedMediaType, {
			detail: `Expected ${accepted.join(" or ")}, found "${contentType}".`,
		});
	}

	if (isBinary(body)) {
		return await readBytes(
			request,
			body.def.maxBytes ?? Number.POSITIVE_INFINITY,
		);
	}

	const text = await (await readBytes(request, maxJsonBytes)).text();

	if (text === "") {
		return undefined;
	}

	if (isTooDeep(text)) {
		// The text may well be valid JSON, so this is not `invalidJson`.
		throw new ContractError(builtInErrors.validationFailed, {
			issues: [
				{
					code: "too_deep",
					message: `No more than ${MAX_JSON_DEPTH} objects and lists may be inside each other.`,
					path: "body",
					pointer: "/body",
				},
			],
		});
	}

	try {
		return JSON.parse(text);
	} catch {
		throw new ContractError(builtInErrors.invalidJson);
	}
};

export interface ReadOptions {
	/** Adds the code of the schema library to each issue. */
	readonly codes: boolean;
	readonly maxJsonBytes: number;
	/** Input JSON Schemas of the parts whose unknown fields are refused. */
	readonly strict?:
		| { readonly body?: JsonSchema; readonly query?: JsonSchema }
		| undefined;
}

export interface ReadRequest {
	/** The validated parts. */
	readonly input: Record<string, unknown>;
	/** The body as it arrived, before validation. */
	readonly rawBody: unknown;
}

const acceptedTypes = (
	method: string,
	body: NonNullable<EndpointDetails["request"]["body"]>,
): readonly string[] => {
	if (isBinary(body)) {
		return body.def.contentTypes;
	}

	// RFC 7396 gives a partial update its own media type.
	return method === "PATCH"
		? ["application/json", "application/merge-patch+json"]
		: ["application/json"];
};

/**
 * Reads and validates every part of a request.
 *
 * @throws {ContractError} With all the issues found, not only the first.
 */
export const readRequest = async (
	endpoint: EndpointDetails,
	request: Request,
	params: Readonly<Record<string, string>>,
	{ codes, maxJsonBytes, strict }: ReadOptions,
): Promise<ReadRequest> => {
	const {
		body,
		cookies,
		headers,
		params: paramsSchema,
		query,
	} = endpoint.request;
	const input: Record<string, unknown> = {};
	const issues: ValidationIssue[] = [];
	let rawBody: unknown;

	const parse = async (name: string, schema: AnySchema, value: unknown) => {
		const result = await validateSchema(schema, value, { codes });

		if (result.issues) {
			for (const issue of result.issues) {
				issues.push({
					...issue,
					path: issue.path ? `${name}.${issue.path}` : name,
					pointer: `${toPointer([name])}${issue.pointer ?? ""}`,
				});
			}
		} else {
			input[name] = result.value;
		}
	};

	const refuseUnknown = (name: "body" | "query", value: unknown) => {
		const schema = strict?.[name];

		if (schema) {
			issues.push(...findUnknownFields(schema, value, [name]));
		}
	};

	if (paramsSchema) {
		await parse("params", paramsSchema, params);
	}

	if (query) {
		const { searchParams } = new URL(request.url);
		const { arrays, schema } = isQuery(query)
			? query.def
			: { arrays: [], schema: query };
		const value = readQuery(searchParams, arrays);
		refuseUnknown("query", value);
		await parse("query", schema, value);
	}

	if (headers) {
		await parse("headers", headers, Object.fromEntries(request.headers));
	}

	if (cookies) {
		await parse("cookies", cookies, readCookies(request.headers.get("cookie")));
	}

	if (body) {
		rawBody = await readBody(
			request,
			body,
			maxJsonBytes,
			acceptedTypes(endpoint.method, body),
		);

		if (isBinary(body)) {
			input["body"] = rawBody;
		} else {
			refuseUnknown("body", rawBody);
			await parse("body", body, rawBody);
		}
	}

	if (issues.length > 0) {
		throw new ContractError(builtInErrors.validationFailed, { issues });
	}

	return { input, rawBody };
};

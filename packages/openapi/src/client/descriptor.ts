import type { HttpMethod } from "../index";

export type BodyKind = "binary" | "empty" | "json";

/** The few facts the client needs to call an endpoint. Generated, so no schema reaches the bundle. */
export interface EndpointDescriptor {
	readonly body: BodyKind;
	/** Media types accepted for a `binary` body. */
	readonly contentTypes?: readonly string[];
	readonly id: string;
	/** Set when the endpoint takes an `Idempotency-Key`, which the client then makes. */
	readonly idempotency?: "optional" | "required";
	readonly method: HttpMethod;
	readonly path: string;
	readonly responses: Readonly<Record<number, BodyKind>>;
}

export interface RequestInput {
	readonly body?: unknown;
	readonly cookies?: unknown;
	readonly headers?: unknown;
	readonly params?: unknown;
	readonly query?: unknown;
}

const toEntries = (values: unknown): [string, unknown][] =>
	typeof values === "object" && values !== null ? Object.entries(values) : [];

const buildPath = (path: string, params: unknown): string => {
	const values = Object.fromEntries(toEntries(params));

	return path.replaceAll(/\{(\w+)\}/gu, (_match, name: string) => {
		const value = values[name];

		if (value === undefined || value === "") {
			throw new Error(
				`Expected a value for the path parameter "${name}" of ${path}.`,
			);
		}

		const text = String(value);

		// URLs resolve these segments, even when encoded, so the request would reach another endpoint.
		if (text === "." || text === "..") {
			throw new Error(
				`Expected the path parameter "${name}" of ${path} to be a value other than "." and "..", found "${text}".`,
			);
		}

		return encodeURIComponent(text);
	});
};

const buildSearch = (query: unknown): string => {
	const search = new URLSearchParams();

	for (const [key, value] of toEntries(query)) {
		for (const item of Array.isArray(value) ? value : [value]) {
			if (item !== undefined && item !== null) {
				search.append(key, String(item));
			}
		}
	}

	const text = search.toString();

	return text ? `?${text}` : "";
};

/**
 * Chooses the media type of a file among those the endpoint accepts. A file
 * often has a more precise type, such as `application/pdf` where the endpoint
 * takes any bytes, and the server would refuse it.
 */
const chooseContentType = (
	file: Blob,
	accepted: readonly string[] = [],
): string => {
	const [type = ""] = file.type.toLowerCase().split(";");
	const [first] = accepted;

	return first === undefined ||
		accepted.some((other) => other.toLowerCase() === type)
		? file.type || "application/octet-stream"
		: first;
};

/**
 * Builds the HTTP request for an endpoint.
 *
 * @throws {Error} When a path parameter is missing, or is `.` or `..`.
 */
export const buildRequest = (
	descriptor: EndpointDescriptor,
	input: RequestInput,
	baseUrl: string,
	init: {
		/** Headers of every call, under those of `headers`. */
		readonly base?: Readonly<Record<string, string>> | undefined;
		readonly headers?: Readonly<Record<string, string>> | undefined;
		readonly signal?: AbortSignal;
	} = {},
): Request => {
	const headers = new Headers();
	// Set one at a time, so a later name replaces an earlier one in any case.
	for (const [name, value] of [
		init.base,
		init.headers,
		{ accept: "application/json, application/problem+json, */*" },
		input.headers,
	].flatMap(toEntries)) {
		if (value !== undefined) {
			headers.set(name, String(value));
		}
	}

	const cookies = toEntries(input.cookies)
		.filter(([, value]) => value !== undefined)
		.map(([name, value]) => `${name}=${encodeURIComponent(String(value))}`);

	if (cookies.length > 0) {
		headers.set("cookie", cookies.join("; "));
	}

	const url = `${baseUrl.replace(/\/$/u, "")}${buildPath(descriptor.path, input.params)}${buildSearch(input.query)}`;
	const request: RequestInit = {
		headers,
		method: descriptor.method,
		redirect: "manual",
	};

	if (init.signal) {
		request.signal = init.signal;
	}

	if (descriptor.body === "json") {
		headers.set(
			"content-type",
			descriptor.contentTypes?.[0] ?? "application/json",
		);
		request.body = JSON.stringify(input.body);
	} else if (descriptor.body === "binary" && input.body instanceof Blob) {
		headers.set(
			"content-type",
			chooseContentType(input.body, descriptor.contentTypes),
		);
		request.body = input.body;
	}

	return new Request(url, request);
};

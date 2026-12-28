import type {
	AnySchema,
	Contract,
	Endpoint,
	ErrorDefinition,
	HttpMethod,
	RequestConfig,
	ResponseDefinition,
} from "../index";
import {
	defineApi,
	defineEndpoint,
	defineEndpointGroup,
	defineError,
	defineRequest,
	defineResponse,
} from "../index";

interface RouteContent {
	readonly content?: Readonly<
		Record<string, { readonly schema?: unknown } | undefined>
	>;
	readonly description?: string;
}

/** The part of `@asteasolutions/zod-to-openapi`'s `RouteConfig` that is read here. */
export interface LegacyRoute {
	readonly description?: string;
	readonly method: string;
	readonly path: string;
	readonly request?: {
		readonly body?: RouteContent;
		readonly headers?: unknown;
		readonly params?: unknown;
		readonly query?: unknown;
	};
	readonly responses: Readonly<
		Record<number | string, RouteContent | undefined>
	>;
	readonly summary?: string;
}

export interface LegacyCollection {
	readonly path: `/${string}`;
	readonly routes: Readonly<Record<string, LegacyRoute>>;
}

const METHODS: Readonly<Record<string, HttpMethod>> = {
	delete: "DELETE",
	get: "GET",
	patch: "PATCH",
	post: "POST",
	put: "PUT",
};

const FIRST_ERROR_STATUS = 400;

const isSchema = (value: unknown): value is AnySchema =>
	typeof value === "object" && value !== null && "~standard" in value;

const readJsonSchema = (
	content: RouteContent | undefined,
): AnySchema | undefined => {
	const schema = content?.content?.["application/json"]?.schema;
	return isSchema(schema) ? schema : undefined;
};

const convertRequest = ({ request }: LegacyRoute): RequestConfig => {
	const parts = {
		body: readJsonSchema(request?.body),
		headers: request?.headers,
		params: request?.params,
		query: request?.query,
	};
	return Object.fromEntries(
		Object.entries(parts).filter(([, schema]) => isSchema(schema)),
	);
};

const convertRoute = (name: string, route: LegacyRoute): Endpoint => {
	const responses: Record<number, ResponseDefinition> = {};
	const errors: ErrorDefinition[] = [];
	for (const [key, response] of Object.entries(route.responses)) {
		const status = Number(key);
		const description = response?.description ?? "";
		if (status >= FIRST_ERROR_STATUS) {
			errors.push(
				defineError({
					code: `http${status}`,
					description,
					resolution: "",
					status,
				}),
			);
		} else {
			const body = readJsonSchema(response);
			responses[status] = defineResponse(
				body ? { body, description } : { description },
			);
		}
	}
	const method = METHODS[route.method.toLowerCase()];
	if (!method) {
		throw new Error(
			`Route "${name}": expected a supported method, found "${route.method}".`,
		);
	}
	const path: `/${string}` = route.path.startsWith("/")
		? `/${route.path.slice(1)}`
		: `/${route.path}`;
	// The path comes from data, so its parameters cannot be checked by the type system.
	return defineEndpoint<Endpoint["def"]>({
		agent: { expose: false },
		description: route.description ?? "",
		errors,
		method,
		path,
		request: defineRequest(convertRequest(route)),
		responses,
		summary: route.summary ?? name,
	});
};

/**
 * Reads route collections written for `@asteasolutions/zod-to-openapi` as a
 * contract, so an existing API can use the client generator before it is migrated.
 *
 * @param collections - Collections by group id.
 * @param info - Title, description and version of the API.
 */
export const fromRouteCollections = (
	collections: Readonly<Record<string, LegacyCollection>>,
	info: {
		readonly description: string;
		readonly title: string;
		readonly version: string;
	},
): Contract =>
	defineApi({
		...info,
		groups: Object.entries(collections).map(([id, { path, routes }]) =>
			defineEndpointGroup({
				description: id,
				endpoints: Object.fromEntries(
					Object.entries(routes).map(([name, route]) => [
						name,
						convertRoute(name, route),
					]),
				),
				id,
				path,
				title: id,
			}),
		),
	});

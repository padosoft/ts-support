/**
 * Compile-time tests: they are verified by `tsc -p tests/tsconfig.json`, not by
 * `bun test`. The single runtime test only keeps the file visible to the runner.
 */
import { describe, expect, it } from "bun:test";
import type { Client, ClientOptions } from "openapi-fetch";
import type { MediaType } from "openapi-typescript-helpers";
import {
	type ApiClientFunctionData,
	type ApiClientFunctionDataSchema,
	type ClientMethodReturn,
	type ClientMiddleware,
	type ClientMiddlewareFunctionParameters,
	type ClientMiddlewareType,
	type CreateClientMiddlewareOptions,
	type CustomMiddlewareCallbackParams,
	type CustomMiddlewareKeys,
	type FailedClientMethodReturn,
	type OnResponseErrorMiddlewareFunction,
	OpenApiClient,
	type OpenApiClientOptions,
	type OpenApiPaths,
	type ReturnTypeFromClientMethod,
	type StoredMiddleware,
	type SuccessfulClientMethodReturn,
} from "../src";
import { pagesOf } from "../src/pages";
import type { Paths, Widget, WidgetClient } from "./helpers";
import type { PagedPaths, Story, StoryClient, StoryPage } from "./paged";

type Equal<A, B> =
	(<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
		? true
		: false;
type Expect<T extends true> = T;

interface Success extends SuccessfulClientMethodReturn {
	data: { schema: Widget };
}

export type Assertions = [
	Expect<
		Equal<
			ClientMiddlewareType,
			"onRequest" | "onResponse" | "onError" | "onResponseError"
		>
	>,
	Expect<Equal<CustomMiddlewareKeys, "onResponseError">>,
	Expect<Equal<ApiClientFunctionData<Success>, { schema: Widget }>>,
	Expect<Equal<ApiClientFunctionDataSchema<Success>, Widget>>,
	Expect<Equal<ReturnTypeFromClientMethod<Success>, Widget>>,
	Expect<Equal<ReturnTypeFromClientMethod<FailedClientMethodReturn>, never>>,
	Expect<Equal<ReturnType<WidgetClient["list"]>, Promise<Widget>>>,
	Expect<Equal<WidgetClient["instance"], Readonly<Client<Paths, MediaType>>>>,
	Expect<
		Equal<WidgetClient["configuration"], Readonly<ClientOptions | undefined>>
	>,
	Expect<
		Equal<
			ConstructorParameters<typeof OpenApiClient<Paths>>,
			[(OpenApiClientOptions | Client<Paths, MediaType> | undefined)?]
		>
	>,
	Expect<Equal<ReturnType<WidgetClient["clone"]>, OpenApiClient<Paths>>>,
	// Options of 1.1.4 are still accepted as they are.
	Expect<ClientOptions extends OpenApiClientOptions ? true : false>,
	// `pagesOf` takes its types from the paths.
	Expect<
		Equal<Yielded<ReturnType<StoryClient["stories"]>["pages"]>, StoryPage>
	>,
	Expect<Equal<Yielded<ReturnType<StoryClient["stories"]>["items"]>, Story>>,
	Expect<Equal<Yielded<ReturnType<StoryClient["rows"]>["items"]>, Story>>,
];

type Yielded<Walk> = Walk extends () => AsyncGenerator<infer Value>
	? Value
	: never;

/** Never called: each wrong name has to be an error. */
export class WrongNames extends OpenApiClient<PagedPaths> {
	wrong(): unknown[] {
		return [
			pagesOf(this, "/stories", {
				style: "cursor",
				// @ts-expect-error - not a query parameter
				cursor: "after",
				next: "next_cursor",
				items: "data",
			}),
			pagesOf(this, "/stories", {
				style: "cursor",
				cursor: "cursor",
				next: "next_cursor",
				// @ts-expect-error - not an array of the page
				items: "next_cursor",
			}),
			// @ts-expect-error - the path parameters are required
			pagesOf(this, "/books/{id}/rows", {
				style: "offset",
				offset: "offset",
				total: "total",
				items: "rows",
			}),
		];
	}
}

/** Never called: each statement only has to type-check. */
export function usage(
	client: WidgetClient,
	modular: ModuleLike<OpenApiPaths>,
	bare: OpenApiClient<OpenApiPaths>,
	generic: OpenApiClient<OpenApiPaths>,
	shared: Client<OpenApiPaths, MediaType>,
	result: ClientMethodReturn,
): unknown[] {
	const onRequest = (
		options: ClientMiddlewareFunctionParameters<"onRequest", WidgetClient>,
	) => {
		options.request.headers.set("x-path", options.schemaPath);
		options.client.list();
	};

	const descriptor = OpenApiClient.createMiddleware({
		name: "validator",
		type: "onResponse",
		middleware: async ({ request, response, schemaPath }) => {
			request.method.toLowerCase();
			response.clone();
			schemaPath.toUpperCase();
		},
	});
	// A descriptor made without an explicit client type fits the base class.
	bare.onResponse(descriptor);
	generic.use(descriptor);
	modular.use({
		name: "label",
		type: "onRequest",
		middleware: ({ client: injected }) => {
			injected.label.trim();
		},
	});
	const createDetached = OpenApiClient.createMiddleware;

	const delegate = <K extends ClientMiddlewareType, N extends string>(
		middleware: ClientMiddleware<K, N, typeof client>,
	) => client.use(middleware);

	const forward = (...args: Parameters<WidgetClient["onRequest"]>) =>
		client.onRequest(...args);

	const handler: OnResponseErrorMiddlewareFunction<WidgetClient> = ({
		client: injected,
		error,
		response,
	}) => {
		injected.list();
		error.message.trim();
		response.status.toFixed();
	};
	client.onResponseError(handler);
	generic.onResponseError(
		handler as unknown as Parameters<typeof generic.onResponseError>[0],
	);

	const options: CreateClientMiddlewareOptions<"onError"> = {
		type: "onError",
		middleware: () => {},
	};
	const stored: StoredMiddleware<WidgetClient> | undefined = undefined;
	const params:
		| CustomMiddlewareCallbackParams<"onResponseError", WidgetClient>
		| undefined = undefined;

	return [
		onRequest,
		createDetached,
		delegate,
		forward,
		options,
		stored,
		params,
		result.response,
		new OpenApiClient<OpenApiPaths>(shared),
		client.eject("validator"),
	];
}

export class ModuleLike<P extends OpenApiPaths> extends OpenApiClient<P> {
	readonly label: string;

	constructor(params?: ConstructorParameters<typeof OpenApiClient<P>>) {
		super(...(params ? params : []));
		this.label = "module";
		this.client = new Proxy(this.client, {});
		this.options = undefined;
		this.middlewares.clear();
	}

	protected override createApiError(status: number, details: unknown): Error {
		return new Error(`${status} ${String(details)}`);
	}

	// Overrides written for 1.1.4, with its narrower options, still fit.
	override setClient(options?: ClientOptions | Client<P, MediaType>): this {
		return super.setClient(options);
	}

	override clone(options?: ClientOptions): OpenApiClient<P> {
		return super.clone(options);
	}

	override onResponseError(
		middleware:
			| OnResponseErrorMiddlewareFunction<this>
			| ClientMiddleware<"onResponseError", string, this>,
	): this {
		return super.onResponseError(middleware);
	}
}

describe("types", () => {
	it("are checked by the TypeScript compiler", () => {
		expect(usage).toBeFunction();
	});
});

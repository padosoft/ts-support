import { describe, expect, it } from "bun:test";
import createClient from "openapi-fetch";
import {
	type ClientMiddleware,
	type OnResponseErrorMiddlewareFunction,
	OpenApiClient,
} from "../src";
import {
	BASE_URL,
	type FakeFetch,
	fakeFetch,
	type Paths,
	setup,
	WidgetClient,
} from "./helpers";

/** `clone()` does not keep the subclass, so calls go through `instance`. */
function call(client: OpenApiClient<Paths>) {
	return client.instance.GET("/widgets");
}

describe("clone", () => {
	it("creates a new client with the same options", async () => {
		const { client, fake } = setup();

		const clone = client.clone();
		await call(clone);

		expect(clone).not.toBe(client);
		expect(clone.instance).not.toBe(client.instance);
		expect(fake.requests[0]?.url).toBe(`${BASE_URL}/widgets`);
	});

	it("merges overrides over the original options", async () => {
		const { client, fake } = setup();

		await call(client.clone({ baseUrl: "https://v2.example.test" }));

		expect(fake.requests[0]?.url).toBe("https://v2.example.test/widgets");
		expect(client.configuration?.baseUrl).toBe(BASE_URL);
	});

	it("reports the configuration on the clone", () => {
		const { client } = setup();

		expect(client.clone().configuration).toEqual(client.configuration);
	});

	it("copies middleware into an independent registry", async () => {
		const { client } = setup();
		const seen: unknown[] = [];
		client.use({
			name: "seen",
			type: "onRequest",
			middleware: (options) => {
				seen.push(options.client);
			},
		});

		const clone = client.clone();
		clone.use({ name: "extra", type: "onRequest", middleware: () => {} });
		await call(clone);

		expect(seen).toEqual([clone]);
		expect(client.registered).toEqual(["seen"]);
	});

	it("passes the clone to shorthand callbacks", async () => {
		const { client } = setup();
		const seen: unknown[] = [];
		client.onRequest(({ client: injected }) => {
			seen.push(injected);
		});

		const clone = client.clone();
		await call(clone);

		expect(seen).toHaveLength(1);
		expect(seen[0]).toBe(clone);
	});

	it("uses only the overrides when the original wraps a client instance", async () => {
		const fake = fakeFetch();
		const client = new WidgetClient(createClient<Paths>());

		await call(client.clone({ baseUrl: BASE_URL, fetch: fake.fetch }));

		expect(fake.requests[0]?.url).toBe(`${BASE_URL}/widgets`);
	});

	it("keeps the original options when a clone is cloned", async () => {
		const { client } = setup();
		const fake = fakeFetch();

		const second = client.clone().clone({
			baseUrl: "https://second.example.test",
		});
		await second.instance.GET("/widgets", { fetch: fake.fetch });

		expect(second.configuration?.baseUrl).toBe("https://second.example.test");
		expect(second.configuration?.fetch).toBe(client.configuration?.fetch);
		expect(fake.requests[0]?.url).toBe("https://second.example.test/widgets");
	});
});

describe("subclassing", () => {
	it("supports constructors with their own arguments", async () => {
		class Tenant extends WidgetClient {
			readonly tenant: string;

			constructor(tenant: string, options: Pick<FakeFetch, "fetch">) {
				super({ baseUrl: `${BASE_URL}/${tenant}`, ...options });
				this.tenant = tenant;
			}
		}
		const fake = fakeFetch();
		const client = new Tenant("acme", { fetch: fake.fetch });

		await client.list();

		expect(fake.requests[0]?.url).toBe(`${BASE_URL}/acme/widgets`);
		expect(client.clone()).toBeInstanceOf(OpenApiClient);
	});

	it("supports spreading a tuple of constructor parameters", () => {
		class Module extends WidgetClient {
			constructor(params?: ConstructorParameters<typeof WidgetClient>) {
				super(...(params ?? []));
			}
		}
		const raw = createClient<Paths>();

		expect(new Module([raw]).instance).toBe(raw);
		expect(new Module().configuration).toBeUndefined();
	});

	it("lets an overridden shorthand forward to other instances", () => {
		class Parent extends WidgetClient {
			readonly child = new WidgetClient();

			override onResponseError(
				middleware:
					| OnResponseErrorMiddlewareFunction<this>
					| ClientMiddleware<"onResponseError", string, this>,
			): this {
				this.child.onResponseError(
					middleware as unknown as Parameters<
						WidgetClient["onResponseError"]
					>[0],
				);
				return this;
			}
		}
		const parent = new Parent();

		parent.onResponseError(() => {});

		expect(parent.child.registered).toEqual(["onResponseError"]);
		expect(parent.registered).toEqual([]);
	});
});

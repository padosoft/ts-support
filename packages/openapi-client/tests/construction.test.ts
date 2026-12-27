import { describe, expect, it } from "bun:test";
import createClient from "openapi-fetch";
import { OpenApiClient } from "../src";
import {
	BASE_URL,
	fakeFetch,
	type Paths,
	setup,
	WidgetClient,
	widget,
} from "./helpers";

describe("constructor", () => {
	it("works without arguments and has no configuration", () => {
		const client = new OpenApiClient<Paths>();

		expect(client.configuration).toBeUndefined();
		expect(typeof client.instance.GET).toBe("function");
	});

	it("builds a client from options and keeps them by reference", async () => {
		const fake = fakeFetch();
		const options = { baseUrl: BASE_URL, fetch: fake.fetch };
		const client = new WidgetClient(options);

		expect(client.configuration).toBe(options);
		expect(await client.list()).toEqual(widget);
		expect(fake.requests[0]?.url).toBe(`${BASE_URL}/widgets`);
	});

	it("wraps an existing openapi-fetch client without configuration", async () => {
		const fake = fakeFetch();
		const raw = createClient<Paths>({ baseUrl: BASE_URL, fetch: fake.fetch });
		const client = new WidgetClient(raw);

		expect(client.instance).toBe(raw);
		expect(client.configuration).toBeUndefined();
		expect(await client.list()).toEqual(widget);
	});

	it("shares native middleware between instances wrapping the same client", async () => {
		const fake = fakeFetch();
		const raw = createClient<Paths>({ baseUrl: BASE_URL, fetch: fake.fetch });
		const first = new WidgetClient(raw);
		const second = new WidgetClient(raw);
		const seen: unknown[] = [];

		first.onRequest(({ client }) => {
			seen.push(client);
		});
		await second.list();

		expect(seen).toEqual([first]);
		expect(second.registered).toEqual([]);
	});
});

describe("static createClient", () => {
	it("returns a plain openapi-fetch client", async () => {
		const fake = fakeFetch();
		const raw = OpenApiClient.createClient<Paths>({
			baseUrl: BASE_URL,
			fetch: fake.fetch,
		});

		const { response } = await raw.GET("/widgets");

		expect(response.status).toBe(200);
	});
});

describe("setClient", () => {
	it("returns this and ignores undefined", () => {
		const { client } = setup();
		const before = client.instance;

		expect(client.setClient()).toBe(client);
		expect(client.setClient(undefined)).toBe(client);
		expect(client.instance).toBe(before);
	});

	it("replaces the client and the configuration when given options", () => {
		const { client } = setup();
		const before = client.instance;
		const options = { baseUrl: "https://other.example.test" };

		expect(client.setClient(options)).toBe(client);
		expect(client.instance).not.toBe(before);
		expect(client.configuration).toBe(options);
	});

	it("drops the previous configuration when given a client instance", () => {
		const { client } = setup();
		const raw = createClient<Paths>();

		client.setClient(raw);

		expect(client.instance).toBe(raw);
		expect(client.configuration).toBeUndefined();
	});

	it("moves native middleware to the new client", async () => {
		const { client } = setup();
		const fake = fakeFetch();
		let calls = 0;
		client.onRequest(() => {
			calls++;
		});

		client.setClient({ baseUrl: BASE_URL, fetch: fake.fetch });
		await client.list();

		expect(calls).toBe(1);
		expect(client.registered).toEqual(["onRequest"]);
	});
});

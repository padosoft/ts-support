/**
 * Faults of 1.1.4, each asserting the fixed behaviour.
 */
import { describe, expect, it } from "bun:test";
import { OpenApiClient } from "../src";
import { json, rejectionOf, setup, WidgetClient } from "./helpers";

describe("fixed faults", () => {
	it("keeps a Problem Details body that has no message", async () => {
		const problem = { title: "Conflict", detail: "Stale", code: "STALE" };
		const { client } = setup(
			() =>
				new Response(JSON.stringify(problem), {
					status: 409,
					headers: { "Content-Type": "application/problem+json" },
				}),
		);

		const error = await rejectionOf(client.list());

		expect(error.message).toBe(`API Error 409: ${JSON.stringify(problem)}`);
		expect(error.cause).toBeInstanceOf(Response);
	});

	it.each([false, 0])("resolves a 200 whose body is %p", async (body) => {
		const { client } = setup(() => json(200, body));

		expect<unknown>(await client.list()).toBe(body);
	});

	it.each(["onRequest", "onResponse"] as const)(
		"stops an ejected %s middleware",
		async (type) => {
			const { client } = setup();
			let calls = 0;
			client.use({
				name: "counter",
				type,
				middleware: () => {
					calls++;
				},
			});

			client.eject("counter");
			await client.list();

			expect(calls).toBe(0);
		},
	);

	it("stops an ejected onError middleware", async () => {
		const { client } = setup(() => {
			throw new TypeError("network down");
		});
		let calls = 0;
		client.onError(() => {
			calls++;
		});

		client.eject("onError");
		await rejectionOf(client.list());

		expect(calls).toBe(0);
	});

	it("replaces a middleware registered again under the same name", async () => {
		const { client } = setup();
		const calls: number[] = [];
		for (const id of [1, 2]) {
			client.use({
				name: "same",
				type: "onRequest",
				middleware: () => {
					calls.push(id);
				},
			});
		}

		await client.list();

		expect(calls).toEqual([2]);
		expect(client.registered).toEqual(["same"]);
	});

	// Without the `createInstance` hook the result stays a plain OpenApiClient.
	it("returns a plain OpenApiClient from clone() on a subclass", () => {
		const { client } = setup();

		const clone = client.clone();

		expect(clone).not.toBeInstanceOf(WidgetClient);
		expect(Object.getPrototypeOf(clone)).toBe(OpenApiClient.prototype);
	});

	it("gives a descriptor with an undefined name the type as name", () => {
		const descriptor = OpenApiClient.createMiddleware({
			// SAFETY: without `exactOptionalPropertyTypes` a caller can pass it.
			name: undefined as unknown as string,
			type: "onRequest",
			middleware: () => {},
		});

		expect<string | undefined>(descriptor.name).toBe("onRequest");
	});
});

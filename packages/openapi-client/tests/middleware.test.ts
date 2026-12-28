import { describe, expect, it } from "bun:test";
import { OpenApiClient } from "../src";
import {
	BASE_URL,
	flush,
	json,
	rejectionOf,
	setup,
	WidgetClient,
	widget,
} from "./helpers";

const failing = () => json(400, { message: "nope" });

describe("static createMiddleware", () => {
	it("keeps an explicit name", () => {
		const middleware = () => {};

		expect(
			OpenApiClient.createMiddleware({
				name: "auth",
				type: "onRequest",
				middleware,
			}),
		).toEqual({ name: "auth", type: "onRequest", middleware });
	});

	it("uses the type as the name when the name is omitted", () => {
		const descriptor = OpenApiClient.createMiddleware({
			type: "onResponse",
			middleware: () => {},
		});

		expect<string>(descriptor.name).toBe("onResponse");
	});

	it("keeps an explicit empty name", () => {
		const descriptor = OpenApiClient.createMiddleware({
			name: "",
			type: "onResponse",
			middleware: () => {},
		});

		expect<string>(descriptor.name).toBe("");
	});

	it("works when detached from the class", () => {
		const { createMiddleware } = OpenApiClient;

		const descriptor = createMiddleware({
			type: "onError",
			middleware: () => {},
		});

		expect<string>(descriptor.name).toBe("onError");
	});
});

describe("use", () => {
	it("returns this, registers by name and injects the client", async () => {
		const { client, fake } = setup();
		let injected: unknown;
		let schemaPath = "";

		const result = client.use({
			name: "auth",
			type: "onRequest",
			middleware: async (options) => {
				injected = options.client;
				schemaPath = options.schemaPath;
				options.request.headers.set("Authorization", "Bearer test");
				return options.request;
			},
		});
		await client.list();

		expect(result).toBe(client);
		expect(client.registered).toEqual(["auth"]);
		expect(injected).toBe(client);
		expect(schemaPath).toBe("/widgets");
		expect(fake.requests[0]?.headers.get("Authorization")).toBe("Bearer test");
	});

	it("runs onRequest in registration order and onResponse in reverse", async () => {
		const { client } = setup();
		const order: string[] = [];
		for (const name of ["a", "b"]) {
			client.use({
				name: `request-${name}`,
				type: "onRequest",
				middleware: () => {
					order.push(`request-${name}`);
				},
			});
			client.use({
				name: `response-${name}`,
				type: "onResponse",
				middleware: () => {
					order.push(`response-${name}`);
				},
			});
		}

		await client.list();

		expect(order).toEqual([
			"request-a",
			"request-b",
			"response-b",
			"response-a",
		]);
	});

	it("rejects the call when an onResponse middleware throws", async () => {
		const { client } = setup();
		const failure = new Error("invalid response");
		client.onResponse(
			OpenApiClient.createMiddleware({
				name: "validator",
				type: "onResponse",
				middleware: async () => {
					throw failure;
				},
			}),
		);

		expect(await rejectionOf(client.list())).toBe(failure);
	});

	it("stores custom middleware without sending it to openapi-fetch", async () => {
		const { client } = setup();
		let calls = 0;
		client.use({
			name: "custom",
			type: "onResponseError",
			middleware: () => {
				calls++;
			},
		});

		await client.list();

		expect(client.registered).toEqual(["custom"]);
		expect(calls).toBe(0);
	});

	it("still applies when a subclass has wrapped the protected client in a Proxy", async () => {
		class Prefixed extends WidgetClient {
			wrap(): void {
				this.client = new Proxy(this.client, {
					get(target, property, receiver) {
						const value: unknown = Reflect.get(target, property, receiver);
						return typeof value === "function" ? value.bind(target) : value;
					},
				});
			}
		}
		const { fake } = setup();
		const client = new Prefixed({ baseUrl: BASE_URL, fetch: fake.fetch });
		client.wrap();
		let calls = 0;
		client.onRequest(() => {
			calls++;
		});

		await client.list();

		expect(calls).toBe(1);
	});
});

describe("eject", () => {
	it("returns this for an unknown name", () => {
		const { client } = setup();

		expect(client.eject("missing")).toBe(client);
	});

	it("stops a custom middleware", async () => {
		const { client } = setup(failing);
		let calls = 0;
		client.onResponseError(() => {
			calls++;
		});

		expect(client.eject("onResponseError")).toBe(client);
		await rejectionOf(client.list());
		await flush();

		expect(calls).toBe(0);
		expect(client.registered).toEqual([]);
	});

	it("removes a native middleware from the registry", () => {
		const { client } = setup();
		client.onRequest(() => {});

		client.eject("onRequest");

		expect(client.registered).toEqual([]);
	});
});

describe("onRequest, onResponse, onError, onResponseError", () => {
	it("registers a callback under the type name and passes the client", async () => {
		const { client } = setup();
		const seen: unknown[] = [];

		expect(
			client.onRequest(({ client: injected }) => {
				seen.push(injected);
			}),
		).toBe(client);
		expect(
			client.onResponse(({ client: injected, response }) => {
				seen.push(injected, response.status);
			}),
		).toBe(client);
		await client.list();

		expect(client.registered).toEqual(["onRequest", "onResponse"]);
		expect(seen).toEqual([client, client, 200]);
	});

	it("registers a descriptor under its own name", () => {
		const { client } = setup();
		const middleware = () => {};

		client
			.onRequest({ name: "a", type: "onRequest", middleware })
			.onResponse({ name: "b", type: "onResponse", middleware })
			.onError({ name: "c", type: "onError", middleware })
			.onResponseError({ name: "d", type: "onResponseError", middleware });

		expect(client.registered).toEqual(["a", "b", "c", "d"]);
	});

	// A client that registers its own callback in the constructor relies on this:
	// a later callback registered by its user must not replace it.
	it("runs every callback when the same shorthand is used twice", async () => {
		const { client } = setup();
		const order: number[] = [];

		client.onRequest(() => {
			order.push(1);
		});
		client.onRequest(() => {
			order.push(2);
		});
		await client.list();

		expect(order).toEqual([1, 2]);
	});

	it("lets an onResponse callback replace the response", async () => {
		const { client } = setup();
		const replacement = { id: "w2", name: "Replaced" };
		client.onResponse(() => json(200, replacement));

		expect(await client.list()).toEqual(replacement);
	});

	it("lets onError recover from a network failure", async () => {
		const { client } = setup(() => {
			throw new TypeError("network down");
		});
		let seen: unknown;
		client.onError(({ error, client: injected }) => {
			seen = injected;
			expect(error).toBeInstanceOf(TypeError);
			return json(200, widget);
		});

		expect(await client.list()).toEqual(widget);
		expect(seen).toBe(client);
	});
});

describe("onResponseError", () => {
	it("receives the response, the thrown error and the client", async () => {
		const { client } = setup(failing);
		const seen: { status: number; error: Error; client: unknown }[] = [];
		client.onResponseError(({ response, error, client: injected }) => {
			seen.push({ status: response.status, error, client: injected });
		});

		const thrown = await rejectionOf(client.list());
		await flush();

		expect(seen).toHaveLength(1);
		expect(seen[0]?.status).toBe(400);
		expect(seen[0]?.error).toBe(thrown);
		expect(seen[0]?.client).toBe(client);
	});

	it("runs handlers in registration order", async () => {
		const { client } = setup(failing);
		const order: string[] = [];
		for (const name of ["first", "second", "third"]) {
			client.onResponseError({
				name,
				type: "onResponseError",
				middleware: () => {
					order.push(name);
				},
			});
		}

		await rejectionOf(client.list());
		await flush();

		expect(order).toEqual(["first", "second", "third"]);
	});

	it("swallows synchronous and asynchronous handler errors", async () => {
		const { client } = setup(failing);
		let reached = false;
		client.onResponseError({
			name: "sync",
			type: "onResponseError",
			middleware: () => {
				throw new Error("sync");
			},
		});
		client.onResponseError({
			name: "async",
			type: "onResponseError",
			middleware: async () => {
				throw new Error("async");
			},
		});
		client.onResponseError({
			name: "last",
			type: "onResponseError",
			middleware: () => {
				reached = true;
			},
		});

		const error = await rejectionOf(client.list());
		await flush();

		expect(error.message).toBe('API Error 400: {"message":"nope"}');
		expect(reached).toBe(true);
	});

	it("is not awaited before the call rejects", async () => {
		const { client } = setup(failing);
		const gate = Promise.withResolvers<void>();
		const events: string[] = [];
		client.onResponseError({
			name: "slow",
			type: "onResponseError",
			middleware: async () => {
				events.push("started");
				await gate.promise;
				events.push("finished");
			},
		});
		client.onResponseError({
			name: "next",
			type: "onResponseError",
			middleware: () => {
				events.push("next");
			},
		});

		await rejectionOf(client.list());
		expect(events).toEqual(["started"]);

		gate.resolve();
		await flush();
		expect(events).toEqual(["started", "finished", "next"]);
	});
});

describe("executeMiddlewaresOfType", () => {
	it("runs through a custom executor, awaits it and returns this", async () => {
		class Executing extends WidgetClient {
			async run(names: string[]): Promise<boolean> {
				const result = await this.executeMiddlewaresOfType(
					"onResponseError",
					{ response: new Response(null), error: new Error("x") },
					async (middleware, options) => {
						names.push(middleware.name);
						expect(options.client).toBe(this);
					},
				);
				return result === this;
			}
		}
		const client = new Executing();
		client.onResponseError(() => {});
		const names: string[] = [];

		expect(await client.run(names)).toBe(true);
		expect(names).toEqual(["onResponseError"]);
	});

	it("lists the native hooks in INTERNAL_MIDDLEWARES", () => {
		class Exposed extends WidgetClient {
			static get internal(): string[] {
				return Exposed.INTERNAL_MIDDLEWARES;
			}
		}

		expect(Exposed.internal).toEqual(["onRequest", "onResponse", "onError"]);
	});
});

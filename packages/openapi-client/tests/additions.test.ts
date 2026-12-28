import { describe, expect, it } from "bun:test";
import createClient, { type Client } from "openapi-fetch";
import type { MediaType } from "openapi-typescript-helpers";
import { ApiError, OpenApiClient } from "../src";
import {
	BASE_URL,
	fakeFetch,
	flush,
	json,
	type Paths,
	rejectionOf,
	setup,
	WidgetClient,
	widget,
} from "./helpers";

function problem(body: unknown, type = "application/problem+json") {
	return new Response(JSON.stringify(body), {
		status: 409,
		headers: { "Content-Type": type },
	});
}

async function apiErrorOf(promise: Promise<unknown>): Promise<ApiError> {
	const error = await rejectionOf(promise);
	if (error instanceof ApiError) return error;
	throw new Error(`Expected an ApiError, got ${String(error)}`);
}

class Kept extends WidgetClient {
	protected override createInstance(client: Client<Paths, MediaType>): Kept {
		return new Kept(client);
	}

	safeList() {
		return this.safeFetchCall(this.client.GET("/widgets"));
	}
}

describe("ApiError", () => {
	it("carries status, code, problem and response", async () => {
		const body = { title: "Conflict", detail: "Stale", code: "STALE" };
		const { client } = setup(() => problem(body));
		let seen: Response | undefined;
		client.onResponseError(({ response }) => {
			seen = response;
		});

		const error = await apiErrorOf(client.list());
		await flush();

		expect(error).toBeInstanceOf(Error);
		expect(error.name).toBe("ApiError");
		expect(error.status).toBe(409);
		expect(error.code).toBe("STALE");
		expect(error.is("STALE")).toBe(true);
		expect(error.is("OTHER")).toBe(false);
		expect(error.problem).toEqual(body);
		expect(error.response).toBe(seen as Response);
		expect(error.cause).toBe(seen);
	});

	it("has the response of a body with a message, and no cause", async () => {
		const body = { message: "no", code: "X" };
		const { client } = setup(() => json(422, body));

		const error = await apiErrorOf(client.list());

		expect(error.problem).toEqual(body);
		expect(error.response?.status).toBe(422);
		expect(error.cause).toBeUndefined();
	});

	it("has no problem for an unreadable body", async () => {
		const { client } = setup(() => new Response("Bad", { status: 400 }));

		const error = await apiErrorOf(client.list());

		expect(error.code).toBe("UNKNOWN");
		expect(error.problem).toBeUndefined();
		expect(error.response?.status).toBe(400);
	});

	it("recognises a problem shape without its content type", async () => {
		const body = { title: "Conflict", status: 409 };
		const { client } = setup(() => problem(body, "application/json"));

		const error = await apiErrorOf(client.list());

		expect(error.message).toBe(`API Error 409: ${JSON.stringify(body)}`);
	});

	it.each([{}, [1], "text"])(
		"reports UNKNOWN for the body %p",
		async (body) => {
			const { client } = setup(() => problem(body));

			const error = await apiErrorOf(client.list());

			expect(error.message).toBe('API Error 409: {"code":"UNKNOWN"}');
		},
	);
});

describe("safeFetchCall", () => {
	it("returns data and response", async () => {
		const fake = fakeFetch();
		const client = new Kept({ baseUrl: BASE_URL, fetch: fake.fetch });

		const result = await client.safeList();

		expect(result.ok).toBe(true);
		expect(result.data).toEqual(widget);
		expect(result.response?.status).toBe(200);
	});

	it("returns an HTTP error and fires onResponseError", async () => {
		const fake = fakeFetch(() => json(400, { message: "nope" }));
		const client = new Kept({ baseUrl: BASE_URL, fetch: fake.fetch });
		let handled: Error | undefined;
		client.onResponseError(({ error }) => {
			handled = error;
		});

		const result = await client.safeList();
		await flush();

		expect(result.ok).toBe(false);
		expect(result.error).toBeInstanceOf(ApiError);
		expect(result.error).toBe(handled as Error);
	});

	it.each([new TypeError("network down"), "down"])(
		"returns the network failure %p as an Error",
		async (failure) => {
			const client = new Kept({
				baseUrl: BASE_URL,
				fetch: async () => {
					throw failure;
				},
			});

			const result = await client.safeList();

			expect(result.error).toBeInstanceOf(Error);
			expect<unknown>(
				failure instanceof Error ? result.error : result.error?.cause,
			).toBe(failure);
		},
	);
});

describe("same name", () => {
	it("keeps unnamed descriptors and shorthand callbacks", async () => {
		const { client } = setup();
		const calls: string[] = [];
		client.onRequest(() => {
			calls.push("constructor");
		});
		for (const id of ["first", "second"]) {
			client.use(
				OpenApiClient.createMiddleware<"onRequest", string, WidgetClient>({
					type: "onRequest",
					middleware: () => {
						calls.push(id);
					},
				}),
			);
		}

		await client.list();

		expect(calls).toEqual(["constructor", "first", "second"]);
	});

	it("ejects shorthand callbacks one at a time, the latest first", async () => {
		const { client } = setup();
		const calls: number[] = [];
		for (const id of [1, 2]) {
			client.onRequest(() => {
				calls.push(id);
			});
		}

		client.eject("onRequest");
		await client.list();
		expect(calls).toEqual([1]);
		expect(client.registered).toEqual(["onRequest"]);

		client.eject("onRequest");
		await client.list();
		expect(calls).toEqual([1]);
		expect(client.registered).toEqual([]);
	});

	it("runs every onResponseError callback", async () => {
		const { client } = setup(() => json(400, { message: "nope" }));
		const calls: number[] = [];
		for (const id of [1, 2]) {
			client.onResponseError(() => {
				calls.push(id);
			});
		}

		await rejectionOf(client.list());
		await flush();

		expect(calls).toEqual([1, 2]);
	});

	it("leaves the middleware of another instance on a shared client", async () => {
		const fake = fakeFetch();
		const raw = createClient<Paths>({ baseUrl: BASE_URL, fetch: fake.fetch });
		const calls: number[] = [];
		const clients = [1, 2].map((id) =>
			new WidgetClient(raw).use({
				name: "auth",
				type: "onRequest",
				middleware: () => {
					calls.push(id);
				},
			}),
		);

		clients[0]?.eject("auth");
		await clients[1]?.list();

		expect(calls).toEqual([2]);
	});
});

describe("setClient", () => {
	it("ejects from the new and the previous client after a move", async () => {
		const { client, fake } = setup();
		let calls = 0;
		client.onRequest(() => {
			calls++;
		});
		const previous = client.instance;

		client.setClient({ baseUrl: BASE_URL, fetch: fake.fetch });
		client.eject("onRequest");
		await client.list();
		await previous.GET("/widgets");

		expect(calls).toBe(0);
	});
});

describe("clone with createInstance", () => {
	it("keeps the subclass, its configuration and every callback", async () => {
		const fake = fakeFetch();
		const client = new Kept({ baseUrl: BASE_URL, fetch: fake.fetch });
		const seen: [number, unknown][] = [];
		for (const id of [1, 2]) {
			client.onRequest(({ client: injected }) => {
				seen.push([id, injected]);
			});
		}

		const clone = client.clone().clone();
		await (clone as unknown as Kept).list();

		expect(clone).toBeInstanceOf(Kept);
		expect(clone.configuration?.baseUrl).toBe(BASE_URL);
		expect(seen.map(([id]) => id)).toEqual([1, 2]);
		expect(seen.every(([, injected]) => injected === clone)).toBe(true);
	});

	it("does not double what the constructor registers", async () => {
		const calls: string[] = [];
		class Authenticated extends WidgetClient {
			constructor(params?: ConstructorParameters<typeof WidgetClient>[0]) {
				super(params);
				this.onRequest(() => {
					calls.push("auth");
				});
			}

			protected override createInstance(client: Client<Paths, MediaType>) {
				return new Authenticated(client);
			}
		}
		const fake = fakeFetch();
		const client = new Authenticated({ baseUrl: BASE_URL, fetch: fake.fetch });

		await (client.clone() as unknown as Authenticated).list();

		expect(calls).toEqual(["auth"]);
	});

	it("keeps the order of native middleware", async () => {
		const { client } = setup();
		const calls: string[] = [];
		const record = (id: string) => () => {
			calls.push(id);
		};
		client.onRequest(record("a"));
		client.use({ name: "x", type: "onRequest", middleware: record("x") });
		client.onRequest(record("b"));

		await client.clone().instance.GET("/widgets");

		expect(calls).toEqual(["a", "x", "b"]);
	});
});

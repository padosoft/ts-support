/** The `retry`, `auth`, `dedupe`, `timeout` and `policies` options. */
import { describe, expect, it, spyOn } from "bun:test";
import createClient from "openapi-fetch";
import { OpenApiClient, type OpenApiClientOptions } from "../src";
import { auth, dedupe, type FetchPolicy, retry, timeout } from "../src/fetch";
import {
	BASE_URL,
	fakeFetch,
	json,
	type Paths,
	rejectionOf,
	setup,
	WidgetClient,
	widget,
} from "./helpers";

const fast = () => retry({ baseDelayMs: 0 });

const flaky = (failures: number, status = 503) => {
	let calls = 0;
	return fakeFetch(() => {
		calls += 1;
		return calls <= failures
			? json(status, { message: "busy" })
			: json(200, widget);
	});
};

const tokens = () => ({
	getToken: () => "token",
	refresh: () => Promise.resolve(),
});

const client = (
	options: Omit<OpenApiClientOptions, "baseUrl">,
	respond?: Parameters<typeof fakeFetch>[0],
) => {
	const fake = fakeFetch(respond);
	return {
		fake,
		client: new WidgetClient({
			baseUrl: BASE_URL,
			fetch: fake.fetch,
			...options,
		}),
	};
};

/** Counts the calls that pass through, under a name of its own. */
const counter = () => {
	const seen: string[] = [];
	const policy: FetchPolicy = {
		name: "counter",
		wrap: (next) => (request) => {
			seen.push(request.url);
			return next(request);
		},
	};
	return { policy, seen };
};

describe("without the new options", () => {
	it("hands openapi-fetch the very options object and no other fetch", () => {
		const fake = fakeFetch();
		const options = { baseUrl: BASE_URL, fetch: fake.fetch };
		const spy = spyOn(OpenApiClient, "createClient");

		const plain = new WidgetClient(options);

		expect(plain.configuration).toBe(options);
		expect(spy.mock.calls.at(-1)?.[0]).toBe(options);
		spy.mockRestore();
	});

	it("calls the user's fetch with the request openapi-fetch built", async () => {
		const calls: unknown[][] = [];
		let built: Request | undefined;
		const plain = new WidgetClient({
			baseUrl: BASE_URL,
			fetch: async (...args: unknown[]) => {
				calls.push(args);
				return json(200, widget);
			},
		});
		plain.onRequest(({ request }) => {
			built = request;
		});

		await plain.list();

		expect(calls).toHaveLength(1);
		expect(calls[0]).toHaveLength(2);
		expect(calls[0]?.[0]).toBe(built);
		expect(calls[0]?.[1]).toBeUndefined();
	});

	it("calls the fetch that was global when the client was built", async () => {
		const original = globalThis.fetch;
		let calls = 0;
		globalThis.fetch = Object.assign(
			async () => {
				calls += 1;
				return json(200, widget);
			},
			{ preconnect: original.preconnect },
		);
		const plain = new WidgetClient({ baseUrl: BASE_URL });
		globalThis.fetch = original;

		await plain.list();

		expect(calls).toBe(1);
	});

	it("ignores values under these names that are not policies", async () => {
		const legacy = { timeout: 5, retry: true } as object;
		const { client: plain, fake } = client(legacy);

		expect(await plain.list()).toEqual(widget);
		expect(fake.requests).toHaveLength(1);
	});
});

describe("policies", () => {
	it("retries, with the user's fetch innermost", async () => {
		const fake = flaky(2);
		const api = new WidgetClient({
			baseUrl: BASE_URL,
			fetch: fake.fetch,
			retry: fast(),
		});

		expect(await api.list()).toEqual(widget);
		expect(fake.requests).toHaveLength(3);
	});

	it("adds a token and refreshes once after a 401", async () => {
		let token = "old";
		const { client: api, fake } = client(
			{
				auth: auth({
					getToken: () => token,
					refresh: () => {
						token = "new";
						return Promise.resolve();
					},
				}),
			},
			(request) =>
				request.headers.get("authorization") === "Bearer new"
					? json(200, widget)
					: json(401, { message: "expired" }),
		);

		expect(await api.list()).toEqual(widget);
		expect(fake.requests).toHaveLength(2);
	});

	it("shares identical reads", async () => {
		const { client: api, fake } = client({ dedupe: dedupe() });

		const answers = await Promise.all([api.list(), api.list()]);

		expect(answers).toEqual([widget, widget]);
		expect(fake.requests).toHaveLength(1);
	});

	it("limits the time, and the failure reaches onError", async () => {
		const api = new WidgetClient({
			baseUrl: BASE_URL,
			fetch: () => new Promise<Response>(() => {}),
			timeout: timeout({ ms: 10 }),
		});
		const errors: unknown[] = [];
		api.onError(({ error }) => {
			errors.push(error);
		});

		const error = await rejectionOf(api.list());

		expect(error.name).toBe("TimeoutError");
		expect(errors).toEqual([error]);
	});

	it("runs more policies inside the others, once for each attempt", async () => {
		const fake = flaky(1);
		const { policy, seen } = counter();
		const api = new WidgetClient({
			baseUrl: BASE_URL,
			fetch: fake.fetch,
			retry: fast(),
			policies: [policy],
		});

		await api.list();

		expect(seen).toHaveLength(2);
	});

	it("works with the global fetch, looked up for each request", async () => {
		const api = new WidgetClient({ baseUrl: BASE_URL, retry: fast() });
		const spy = spyOn(globalThis, "fetch").mockImplementation(
			Object.assign(async () => json(200, widget), {
				preconnect: () => {},
			}),
		);

		expect(await api.list()).toEqual(widget);
		expect(spy).toHaveBeenCalledTimes(1);
		spy.mockRestore();
	});

	it("keeps configuration as given", () => {
		const policy = fast();
		const { client: api } = client({ retry: policy });

		expect(api.configuration).toMatchObject({ retry: policy });
	});
});

describe("policies and setClient", () => {
	it("builds the pipeline from the new options", async () => {
		const fake = flaky(1);
		const { client: api } = setup();

		api.setClient({ baseUrl: BASE_URL, fetch: fake.fetch, retry: fast() });

		expect(await api.list()).toEqual(widget);
		expect(fake.requests).toHaveLength(2);
	});

	it("drops them when the new options have none", async () => {
		const fake = flaky(1);
		const { client: api } = client({ retry: fast() });

		api.setClient({ baseUrl: BASE_URL, fetch: fake.fetch });

		expect((await rejectionOf(api.list())).message).toContain("503");
		expect(fake.requests).toHaveLength(1);
	});

	it("uses a client instance as it is", async () => {
		const fake = flaky(1);
		const { client: api } = client({ retry: fast() });

		api.setClient(
			createClient<Paths>({ baseUrl: BASE_URL, fetch: fake.fetch }),
		);

		expect((await rejectionOf(api.list())).message).toContain("503");
		expect(api.configuration).toBeUndefined();
	});
});

describe("policies and clone", () => {
	it("keeps them, with state of its own", async () => {
		const { client: api, fake } = client({ dedupe: dedupe() });
		const copy = api.clone() as unknown as WidgetClient;
		Object.setPrototypeOf(copy, WidgetClient.prototype);

		await Promise.all([api.list(), copy.list()]);

		expect(fake.requests).toHaveLength(2);
		expect(copy.configuration).toEqual(api.configuration);
	});

	it("can add or remove a policy", async () => {
		const fake = flaky(1);
		const api = new WidgetClient({ baseUrl: BASE_URL, fetch: fake.fetch });
		const copy = api.clone({ retry: fast() });
		Object.setPrototypeOf(copy, WidgetClient.prototype);

		expect(await (copy as unknown as WidgetClient).list()).toEqual(widget);

		const bare = copy.clone({ retry: undefined });
		expect(bare.configuration?.fetch).toBe(fake.fetch);
		expect(
			(bare.configuration as OpenApiClientOptions | undefined)?.retry,
		).toBeUndefined();
	});
});

describe("policies and middleware", () => {
	it("runs hooks once for each call, not for each attempt", async () => {
		const fake = flaky(2);
		const api = new WidgetClient({
			baseUrl: BASE_URL,
			fetch: fake.fetch,
			retry: fast(),
		});
		const log: string[] = [];
		api.onRequest(() => {
			log.push("request");
		});
		api.onResponse(({ response }) => {
			log.push(`response ${response.status}`);
		});
		api.onResponseError(() => {
			log.push("error");
		});

		await api.list();

		expect(log).toEqual(["request", "response 200"]);
		expect(fake.requests).toHaveLength(3);
	});

	it("keeps an Authorization header that a middleware set", async () => {
		const { client: api, fake } = client({ auth: auth(tokens()) });
		api.onRequest(({ request }) => {
			request.headers.set("authorization", "Basic mine");
		});

		await api.list();

		expect(fake.requests[0]?.headers.get("authorization")).toBe("Basic mine");
	});

	it("adds the token again once that middleware is ejected", async () => {
		const { client: api, fake } = client({ auth: auth(tokens()) });
		api.use({
			name: "own",
			type: "onRequest",
			middleware: ({ request }) => {
				request.headers.set("authorization", "Basic mine");
			},
		});
		api.eject("own");

		await api.list();

		expect(fake.requests[0]?.headers.get("authorization")).toBe("Bearer token");
	});

	it("sends nothing when a middleware answers itself", async () => {
		const { client: api, fake } = client({ retry: fast() });
		api.onRequest(() => json(200, widget));

		expect(await api.list()).toEqual(widget);
		expect(fake.requests).toHaveLength(0);
	});

	it("sends the body again on a retry, with the middleware's headers", async () => {
		const bodies: string[] = [];
		const api = new (class extends OpenApiClient<Paths> {
			put() {
				return this.client.request(
					"put" as never,
					"/widgets" as never,
					{ body: { name: "a" } } as never,
				);
			}
		})({
			baseUrl: BASE_URL,
			retry: fast(),
			fetch: async (request) => {
				bodies.push(`${request.headers.get("x-mine")} ${await request.text()}`);
				return json(bodies.length === 1 ? 503 : 200, widget);
			},
		});
		api.onRequest(({ request }) => {
			request.headers.set("x-mine", "yes");
		});

		await api.put();

		expect(bodies).toEqual(['yes {"name":"a"}', 'yes {"name":"a"}']);
	});
});

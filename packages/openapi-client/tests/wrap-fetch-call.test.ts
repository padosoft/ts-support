import { describe, expect, it } from "bun:test";
import { ApiError } from "../src";
import {
	flush,
	json,
	rejectionOf,
	setup,
	WidgetClient,
	widget,
} from "./helpers";

describe("wrapFetchCall", () => {
	it("returns the body of a 200", async () => {
		const { client } = setup();

		expect(await client.list()).toEqual(widget);
	});

	it("returns undefined for a 204", async () => {
		const { client, fake } = setup(() => new Response(null, { status: 204 }));

		expect(await client.remove("w1")).toBeUndefined();
		expect(fake.requests[0]?.method).toBe("DELETE");
	});

	it("puts an error body with a message into the error message", async () => {
		const body = { message: "Name is required", code: "INVALID" };
		const { client } = setup(() => json(422, body));

		const error = await rejectionOf(client.list());

		expect(error.constructor).toBe(ApiError);
		expect(error.message).toBe(
			'API Error 422: {"message":"Name is required","code":"INVALID"}',
		);
		expect(error.cause).toBeUndefined();
		expect("cause" in error).toBe(false);
	});

	it("turns the cause of an error body into Error.cause", async () => {
		const { client } = setup(() =>
			json(500, { message: "boom", cause: "database" }),
		);

		const error = await rejectionOf(client.list());

		expect(error.message).toBe('API Error 500: {"message":"boom"}');
		expect(error.cause).toBe("database");
	});

	it.each([
		["a JSON body without message", () => json(400, { reason: "x" })],
		["an empty message", () => json(400, { message: "" })],
		["a plain text body", () => new Response("Bad", { status: 400 })],
		["an empty body", () => new Response(null, { status: 400 })],
	])(
		"reports UNKNOWN with the response as cause for %s",
		async (_, respond) => {
			const { client } = setup(respond);
			let seen: Response | undefined;
			client.onResponseError(({ response }) => {
				seen = response;
			});

			const error = await rejectionOf(client.list());
			await flush();

			expect(error.message).toBe('API Error 400: {"code":"UNKNOWN"}');
			expect(error.cause).toBeInstanceOf(Response);
			expect(error.cause).toBe(seen);
		},
	);

	it("rejects with the fetch error on a network failure", async () => {
		const failure = new TypeError("network down");
		const { client } = setup(() => {
			throw failure;
		});
		let responseErrors = 0;
		client.onResponseError(() => {
			responseErrors++;
		});

		expect(await rejectionOf(client.list())).toBe(failure);
		await flush();
		expect(responseErrors).toBe(0);
	});
});

describe("createApiError override", () => {
	class DomainError extends Error {
		readonly status: number;
		readonly details: unknown;

		constructor(status: number, details: unknown) {
			super(`domain ${status}`);
			this.status = status;
			this.details = details;
		}
	}

	class DomainClient extends WidgetClient {
		protected override createApiError(status: number, details: unknown): Error {
			return new DomainError(status, details);
		}
	}

	async function fail(respond: () => Response) {
		const client = new DomainClient();
		const { fake } = setup(respond);
		client.setClient({ baseUrl: "https://api.example.test", ...fake });
		let handled: Error | undefined;
		client.onResponseError(({ error }) => {
			handled = error;
		});
		const error = await rejectionOf(client.list());
		await flush();
		expect(handled).toBe(error);
		expect(error).toBeInstanceOf(DomainError);
		return error as DomainError;
	}

	it("receives the parsed body when it has a message", async () => {
		const body = { message: "no", cause: "c", code: "X" };
		const error = await fail(() => json(409, body));

		expect(error.status).toBe(409);
		expect(error.details).toEqual(body);
		expect(error.message).toBe("domain 409");
	});

	it("receives only UNKNOWN and the response when there is no message", async () => {
		const error = await fail(() => json(409, { title: "Conflict" }));
		const details = error.details as { code: string; cause: unknown };

		expect(Object.keys(details).sort()).toEqual(["cause", "code"]);
		expect(details.code).toBe("UNKNOWN");
		expect(details.cause).toBeInstanceOf(Response);
	});
});

describe("default createApiError", () => {
	class Exposed extends WidgetClient {
		make(status: number, details: unknown): Error {
			return this.createApiError(status, details);
		}
	}
	const client = new Exposed();

	it.each([
		["text", 'API Error 418: "text"'],
		[null, "API Error 418: null"],
		[{ big: 1n }, 'API Error 418: {"big":"1"}'],
		[undefined, "API Error 418: undefined"],
	])("formats %p", (details, message) => {
		expect(client.make(418, details).message).toBe(message);
	});

	it("marks circular references", () => {
		const details: Record<string, unknown> = {};
		details["self"] = details;

		expect(client.make(500, details).message).toBe(
			'API Error 500: {"self":"[Circular]"}',
		);
	});
});

// 2xx answers whose `data` is falsy are successes too.
describe("wrapFetchCall with a successful answer and no usable body", () => {
	it.each([
		["a 200 with null", () => json(200, null), null],
		["a 200 with an empty string", () => json(200, ""), ""],
		[
			"a 201 with an empty body",
			() => new Response("", { status: 201 }),
			undefined,
		],
		[
			"a 202 with Content-Length 0",
			() =>
				new Response(null, {
					status: 202,
					headers: { "Content-Length": "0" },
				}),
			undefined,
		],
	])("resolves %s", async (_, respond, expected) => {
		const { client } = setup(respond);
		let responseErrors = 0;
		client.onResponseError(() => {
			responseErrors++;
		});

		expect<unknown>(await client.list()).toBe(expected);
		await flush();
		expect(responseErrors).toBe(0);
	});
});

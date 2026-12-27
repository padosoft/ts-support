import { describe, expect, it } from "bun:test";
import { OpenApiClient } from "../src";
import { BASE_URL, fakeFetch, json, rejectionOf } from "./helpers";
import { StoryClient, stories } from "./paged";

const cursorPages: Record<string, unknown> = {
	"": { data: [{ id: "a" }, { id: "b" }], next_cursor: "2" },
	"2": { data: [{ id: "c" }], next_cursor: null },
};

const byCursor = (request: Request) =>
	json(200, cursorPages[new URL(request.url).searchParams.get("cursor") ?? ""]);

const all = ["a", "b", "c", "d", "e"].map((id) => ({ id }));

const byOffset = (request: Request) => {
	const offset = Number(new URL(request.url).searchParams.get("offset") ?? 0);
	return json(200, { rows: all.slice(offset, offset + 2), total: all.length });
};

const collect = async <Value>(source: AsyncIterable<Value>) => {
	const values: Value[] = [];
	for await (const value of source) values.push(value);
	return values;
};

describe("pagesOf with a cursor", () => {
	it("walks items and pages, keeping the other query values", async () => {
		const { api, fake } = stories(byCursor);
		const list = api.stories();

		expect(await collect(list.items())).toEqual([
			{ id: "a" },
			{ id: "b" },
			{ id: "c" },
		]);
		expect(await collect(list.pages())).toHaveLength(2);
		expect(fake.requests.map((request) => request.url)).toEqual(
			[1, 2].flatMap(() => [
				`${BASE_URL}/stories?limit=2`,
				`${BASE_URL}/stories?limit=2&cursor=2`,
			]),
		);
	});

	it("asks for nothing before it is iterated", () => {
		const { api, fake } = stories(byCursor);

		api.stories();

		expect(fake.requests).toHaveLength(0);
	});

	it("stops when the server repeats a cursor", async () => {
		const { api, fake } = stories(() =>
			json(200, { data: [{ id: "a" }], next_cursor: "same" }),
		);

		const error = await rejectionOf(collect(api.stories().items()));

		expect(error.message).toContain('repeated the cursor "same"');
		expect(fake.requests).toHaveLength(2);
	});

	it("stops on an aborted signal, between items and between pages", async () => {
		const { api, fake } = stories(byCursor);
		const controller = new AbortController();
		const seen: unknown[] = [];

		const error = await rejectionOf(
			(async () => {
				for await (const item of api.stories(controller.signal).items()) {
					seen.push(item);
					controller.abort(new Error("enough"));
				}
			})(),
		);

		expect(error.message).toBe("enough");
		expect(seen).toHaveLength(1);
		expect(fake.requests).toHaveLength(1);

		expect(
			(await rejectionOf(collect(api.stories(controller.signal).pages())))
				.message,
		).toBe("enough");
		expect(fake.requests).toHaveLength(1);
	});

	it("gives the signal to the request", async () => {
		const controller = new AbortController();
		const { api, fake } = stories(byCursor);

		await collect(api.stories(controller.signal).items());
		controller.abort();

		expect(fake.requests[0]?.signal.aborted).toBe(true);
	});

	it("throws the errors of the client", async () => {
		const { api } = stories(() => json(500, { message: "no" }));
		const heard: number[] = [];
		api.onResponseError(({ response }) => {
			heard.push(response.status);
		});

		const error = await rejectionOf(collect(api.stories().items()));

		expect(error.message).toBe('API Error 500: {"message":"no"}');
		expect(heard).toEqual([500]);
	});
});

describe("pagesOf with an offset", () => {
	it("walks to the total, with path parameters", async () => {
		const { api, fake } = stories(byOffset);

		expect(await collect(api.rows("x").items())).toEqual(all);
		expect(fake.requests.map((request) => request.url)).toEqual([
			`${BASE_URL}/books/x/rows`,
			`${BASE_URL}/books/x/rows?offset=2`,
			`${BASE_URL}/books/x/rows?offset=4`,
		]);
	});

	it("ends on an empty page without a total", async () => {
		const { api, fake } = stories((request) =>
			json(200, {
				rows: new URL(request.url).searchParams.has("offset")
					? []
					: all.slice(0, 1),
			}),
		);

		expect(await collect(api.rows("x").items())).toEqual(all.slice(0, 1));
		expect(fake.requests).toHaveLength(2);
	});

	it("works on a client built from an instance", async () => {
		const fake = fakeFetch(byCursor);
		const source = new StoryClient({ baseUrl: BASE_URL, fetch: fake.fetch });
		const shared = new StoryClient(source.instance as never);

		expect(await collect(shared.stories().items())).toHaveLength(3);
		expect(shared).toBeInstanceOf(OpenApiClient);
	});
});

/**
 * The page walk and the abort errors are copies of rules of
 * `@padosoft/openapi`. The same cases go through both, so a difference fails.
 */
import { describe, expect, it } from "bun:test";
import { PagedCall, type PageFields } from "@padosoft/openapi/client/pages";
import { abortReason } from "../../openapi/src/client/fetch/abort";
import { OpenApiClient } from "../src";
import { waitFor } from "../src/operations";
import { pagesOf } from "../src/pages";
import { BASE_URL, fakeFetch, json, rejectionOf } from "./helpers";
import { type PagedPaths, StoryClient } from "./paged";

type Query = Record<string, string>;

interface Walk {
	asked: Query[];
	outcome: unknown[];
}

const collect = async (source: AsyncIterable<unknown>): Promise<unknown[]> => {
	const outcome: unknown[] = [];
	try {
		for await (const item of source) outcome.push(item);
	} catch (error) {
		// The generated client keeps the reason in `cause`.
		outcome.push(
			error instanceof Error ? (error.cause ?? error.message) : error,
		);
	}
	return outcome;
};

const cursor: PageFields = {
	style: "cursor",
	cursor: "cursor",
	next: "next_cursor",
	items: "data",
};

const offset: PageFields = {
	style: "offset",
	offset: "offset",
	total: "total",
	items: "rows",
};

/** The walk of `pagesOf`, over the answers in order. */
const ours = async (
	fields: PageFields,
	query: Query,
	pages: unknown[],
): Promise<Walk> => {
	const left = [...pages];
	const fake = fakeFetch(() => json(200, left.shift()));
	const api = new StoryClient({ baseUrl: BASE_URL, fetch: fake.fetch });
	// The names are those of `fields`; the paths of the two lists differ only in type.
	const list = pagesOf(api, "/books/{id}/rows", {
		...(fields as { style: "offset"; offset: "offset"; total: "total" }),
		items: fields.items as "rows",
		init: { params: { path: { id: "x" }, query: query as object } },
	});
	const outcome = await collect(list.items());
	const asked = fake.requests.map((request) =>
		Object.fromEntries(new URL(request.url).searchParams),
	);
	return { asked, outcome };
};

/** The walk of a generated client, over the same answers. */
const theirs = async (
	fields: PageFields,
	query: Query,
	pages: unknown[],
): Promise<Walk> => {
	const left = [...pages];
	const asked: Query[] = [];
	const call = new PagedCall<Record<200, { body: unknown }>, never, unknown>(
		"list",
		fields,
		{ query },
		async (input) => {
			const entries = Object.entries(input.query ?? {});
			asked.push(Object.fromEntries(entries.map(([k, v]) => [k, String(v)])));
			return {
				ok: true,
				status: 200,
				data: left.shift() as never,
				response: new Response(),
			};
		},
		undefined,
	);
	const outcome = await collect(call.items());
	return { asked, outcome };
};

const item = (id: string) => ({ id });

const CASES: [string, PageFields, Query, unknown[]][] = [
	[
		"cursors to the end",
		cursor,
		{ limit: "1" },
		[
			{ data: [item("a")], next_cursor: "2" },
			{ data: [], next_cursor: "3" },
			{ data: [item("b")], next_cursor: null },
		],
	],
	["an empty cursor", cursor, {}, [{ data: [item("a")], next_cursor: "" }]],
	[
		"a repeated cursor",
		cursor,
		{},
		[
			{ data: [item("a")], next_cursor: "2" },
			{ data: [item("b")], next_cursor: "2" },
		],
	],
	[
		"the starting cursor again",
		cursor,
		{ cursor: "1" },
		[{ data: [item("a")], next_cursor: "1" }],
	],
	[
		"offsets to the total",
		offset,
		{ offset: "1" },
		[
			{ rows: [item("b")], total: 3 },
			{ rows: [item("c")], total: 3 },
		],
	],
	[
		"offsets to an empty page",
		offset,
		{},
		[{ rows: [item("a")] }, { rows: [] }],
	],
	["a page without its list", offset, {}, [{ total: 5 }]],
];

describe("the same as a generated client", () => {
	it.each(CASES)("walks %s", async (_name, fields, query, pages) => {
		const expected = await theirs(fields, query, pages);

		expect(await ours(fields, query, pages)).toEqual(expected);
		expect(expected.asked.length).toBeGreaterThan(0);
	});

	it.each([
		["with a reason", new Error("enough")],
		["without a reason", undefined],
	])("gives the reason of an abort %s", async (_name, reason) => {
		// Not every runtime gives signals a reason, so one is made by hand.
		const signal = {
			aborted: true,
			reason,
			addEventListener: () => {},
			removeEventListener: () => {},
		} as unknown as AbortSignal;
		const expected = abortReason(signal) as Error;
		const api = new StoryClient({ baseUrl: BASE_URL });
		const walked = api.stories(signal).items();
		const waited = waitFor(
			new OpenApiClient<PagedPaths>({ baseUrl: BASE_URL }),
			new Promise<{ response: Response }>(() => {}),
			{ signal },
		);

		for (const error of [
			await rejectionOf(walked.next()),
			await rejectionOf(waited),
		]) {
			expect([error.name, error.message]).toEqual([
				expected.name,
				expected.message,
			]);
		}
	});
});

describe("one name for two types", () => {
	const setup = () => {
		const fake = fakeFetch(() => json(200, {}));
		const api = new OpenApiClient<PagedPaths>({
			baseUrl: BASE_URL,
			fetch: fake.fetch,
		});
		const seen: number[] = [];
		api.use({
			name: "auth",
			type: "onRequest",
			middleware: ({ request }) => {
				request.headers.set("authorization", "Bearer t");
				return request;
			},
		});
		api.use({
			name: "auth",
			type: "onResponse",
			middleware: ({ response }) => {
				seen.push(response.status);
			},
		});
		const call = async () => {
			await api.instance.GET("/stories");
			return fake.requests.at(-1)?.headers.get("authorization");
		};
		return { api, call, seen };
	};

	it("runs both, as 1.1.4 did, and in a clone", async () => {
		const { api, call, seen } = setup();

		expect(await call()).toBe("Bearer t");
		await api.clone().instance.GET("/stories");
		expect(seen).toEqual([200, 200]);
	});

	it("ejects both", async () => {
		const { api, call, seen } = setup();
		api.eject("auth");

		expect(await call()).toBeNull();
		expect(seen).toEqual([]);
	});
});

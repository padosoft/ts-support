/** A client with one endpoint paged by cursor and one by offset. */
import { OpenApiClient } from "../src";
import { pagesOf } from "../src/pages";
import { BASE_URL, fakeFetch } from "./helpers";

export interface Story {
	id: string;
}

export interface StoryPage {
	data: Story[];
	next_cursor: string | null;
}

export interface RowPage {
	rows: Story[];
	total?: number;
}

export type PagedPaths = {
	"/stories": {
		get: {
			parameters: { query?: { cursor?: string; limit?: number } };
			responses: {
				200: { content: { "application/json": { schema: StoryPage } } };
			};
		};
	};
	"/books/{id}/rows": {
		get: {
			parameters: { path: { id: string }; query?: { offset?: number } };
			responses: {
				200: { content: { "application/json": RowPage } };
			};
		};
	};
};

export class StoryClient extends OpenApiClient<PagedPaths> {
	stories(signal?: AbortSignal) {
		return pagesOf(this, "/stories", {
			init: { params: { query: { limit: 2 } } },
			style: "cursor",
			cursor: "cursor",
			next: "next_cursor",
			items: "data",
			signal,
		});
	}

	rows(id: string) {
		return pagesOf(this, "/books/{id}/rows", {
			init: { params: { path: { id } } },
			style: "offset",
			offset: "offset",
			total: "total",
			items: "rows",
		});
	}
}

export function stories(respond: (request: Request) => Response) {
	const fake = fakeFetch(respond);
	const api = new StoryClient({ baseUrl: BASE_URL, fetch: fake.fetch });
	return { api, fake };
}

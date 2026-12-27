import { OpenApiClient } from "../src";

export interface Widget {
	id: string;
	name: string;
}

interface ErrorContent {
	content: { "application/json": { schema: { message?: string } } };
}

export type Paths = {
	"/widgets": {
		get: {
			responses: {
				200: { content: { "application/json": { schema: Widget } } };
				default: ErrorContent;
			};
		};
	};
	"/widgets/{id}": {
		delete: {
			parameters: { path: { id: string } };
			responses: { default: ErrorContent };
		};
	};
};

export const BASE_URL = "https://api.example.test";

export interface FakeFetch {
	fetch: (request: Request) => Promise<Response>;
	requests: Request[];
}

export function fakeFetch(
	respond: (request: Request) => Response = () => json(200, widget),
): FakeFetch {
	const requests: Request[] = [];
	return {
		requests,
		fetch: async (request) => {
			requests.push(request);
			return respond(request);
		},
	};
}

export const widget: Widget = { id: "w1", name: "Widget" };

export function json(status: number, body: unknown): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "Content-Type": "application/json" },
	});
}

export class WidgetClient extends OpenApiClient<Paths> {
	list() {
		return this.wrapFetchCall(this.client.GET("/widgets"));
	}

	remove(id: string) {
		return this.wrapFetchCall(
			this.client.DELETE("/widgets/{id}", { params: { path: { id } } }),
		);
	}

	get registered(): string[] {
		return [...this.middlewares.keys()];
	}
}

export function setup(respond?: (request: Request) => Response) {
	const fake = fakeFetch(respond);
	const client = new WidgetClient({ baseUrl: BASE_URL, fetch: fake.fetch });
	return { client, fake };
}

/** Lets fire-and-forget `onResponseError` handlers finish. */
export function flush(): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, 0));
}

export async function rejectionOf(promise: Promise<unknown>): Promise<Error> {
	try {
		await promise;
	} catch (error) {
		if (error instanceof Error) return error;
		throw new Error(`Rejected with a non-Error value: ${String(error)}`);
	}
	throw new Error("Expected the promise to reject");
}

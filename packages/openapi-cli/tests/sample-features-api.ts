import {
	defineAgentApproval,
	defineApi,
	defineConventions,
	defineEndpoint,
	defineEndpointGroup,
	defineExample,
	defineOperation,
	definePagination,
	defineRequest,
	defineResponse,
	defineStream,
} from "@padosoft/openapi";
import { z } from "zod";

const pages = definePagination({
	request: { cursor: "cursor", limit: "limit" },
	response: { items: "items", next: "next_cursor" },
	style: "cursor",
});
const bookSchema = z.object({
	id: z.string().meta({ description: "Id of the book." }),
});
const pageSchema = z.object({
	items: z.array(bookSchema),
	next_cursor: z.string().nullable(),
});
const proposalSchema = z.object({
	object: z.literal("proposal"),
	operation_url: z.string().nullable(),
	status: z.enum(["pending", "approved", "rejected"]),
});
const params = z.object({
	id: z.string().meta({ description: "Id of the book." }),
});

const list = defineEndpoint({
	agent: { effect: "read", expose: true },
	description: "Lists the books one page at a time.",
	method: "GET",
	pagination: pages,
	path: "/",
	request: defineRequest({
		query: z.object({
			cursor: z.string().optional().meta({ description: "Where to start." }),
			limit: z.coerce
				.number<number>()
				.optional()
				.meta({ description: "Most books to return." }),
		}),
	}),
	responses: {
		200: defineResponse({
			body: pageSchema,
			description: "A page of books.",
			examples: [
				defineExample(pageSchema, {
					name: "Last page",
					value: { items: [{ id: "a" }], next_cursor: null },
				}),
			],
		}),
	},
	summary: "List books",
});

const update = defineEndpoint({
	agent: { effect: "write", expose: true },
	concurrency: "if_match",
	description: "Changes a book.",
	idempotency: "required",
	method: "PATCH",
	path: "/{id}",
	request: defineRequest({ body: bookSchema, params }),
	responses: {
		200: defineResponse({
			body: bookSchema,
			description: "The book.",
			headers: z.object({ etag: z.string() }),
		}),
	},
	summary: "Change a book",
});

const create = defineEndpoint({
	agent: { effect: "write", expose: true },
	description: "Adds a book.",
	idempotency: "optional",
	method: "POST",
	path: "/",
	request: defineRequest({ body: bookSchema }),
	responses: {
		201: defineResponse({ body: bookSchema, description: "The book." }),
	},
	summary: "Add a book",
});

const render = defineEndpoint({
	agent: { effect: "write", expose: true },
	description: "Renders a cover.",
	method: "POST",
	operation: defineOperation({ result: z.object({ url: z.string() }) }),
	path: "/{id}/covers",
	request: defineRequest({ params }),
	responses: {},
	summary: "Render a cover",
});

const scan = defineEndpoint({
	agent: { expose: false },
	description: "Scans every shelf.",
	method: "POST",
	operation: defineOperation({ result: z.object({ found: z.int() }) }),
	path: "/scans",
	responses: {},
	summary: "Scan the shelves",
});

const watch = defineEndpoint({
	agent: { expose: false },
	description: "Follows the changes.",
	method: "GET",
	path: "/changes",
	responses: {},
	stream: defineStream({ events: { changed: bookSchema } }),
	summary: "Watch the books",
});

export const featureLibrary = defineApi({
	agentApproval: defineAgentApproval({
		body: proposalSchema,
		follow: {
			approved: "approved",
			operation: "operation_url",
			pending: "pending",
			status: "status",
		},
	}),
	conventions: defineConventions({
		codeCase: "snake_case",
		pagination: pages,
	}),
	description: "A library with every feature.",
	groups: [
		defineEndpointGroup({
			description: "Books.",
			endpoints: { create, list, render, scan, update, watch },
			id: "books",
			path: "/books",
			title: "Books",
		}),
		defineEndpointGroup({
			description: "Only live events.",
			endpoints: { watch },
			id: "live",
			path: "/live",
			title: "Live",
		}),
	],
	title: "Library",
	version: "2.0.0",
});

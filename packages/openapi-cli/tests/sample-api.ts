import {
	defineApi,
	defineEndpoint,
	defineEndpointGroup,
	defineError,
	defineExample,
	defineQuery,
	defineRequest,
	defineResponse,
} from "@padosoft/openapi";
import { z } from "zod";

const bookSchema = z.object({
	id: z.string().meta({ description: "Id of the book." }),
	title: z.string().meta({ description: "Title of the book." }),
});

const bookNotFound = defineError({
	code: "bookNotFound",
	description: "The book does not exist.",
	resolution: "List the books and use one of their ids.",
	status: 404,
});

const list = defineEndpoint({
	agent: { effect: "read", expose: true },
	description: "Lists the books, optionally only those with a tag.",
	method: "GET",
	path: "/",
	request: defineRequest({
		query: defineQuery(
			z.object({
				tags: z
					.array(z.string())
					.optional()
					.meta({ description: "Tags to keep." }),
			}),
			{ arrays: ["tags"] },
		),
	}),
	responses: {
		200: defineResponse({
			body: z.object({ items: z.array(bookSchema) }),
			description: "The books.",
			examples: [
				defineExample(z.object({ items: z.array(bookSchema) }), {
					name: "One book",
					value: { items: [{ id: "a", title: "Gardens" }] },
				}),
			],
		}),
	},
	summary: "List books",
});

const rename = defineEndpoint({
	agent: { effect: "write", expose: true },
	description: "Changes the title of a book.",
	errors: [bookNotFound],
	method: "PUT",
	path: "/{id}",
	request: defineRequest({
		body: z.object({
			title: z.string().min(1).meta({ description: "The new title." }),
		}),
		params: z.object({
			id: z.string().meta({ description: "Id of the book." }),
		}),
	}),
	responses: {
		200: defineResponse({ body: bookSchema, description: "The book." }),
	},
	scopes: ["write"],
	summary: "Rename a book",
});

export const library = defineApi({
	description: "A small library.",
	groups: [
		defineEndpointGroup({
			description: "Books on the shelves.",
			endpoints: { list, rename },
			id: "books",
			path: "/books",
			title: "Books",
		}),
	],
	scopes: { write: "Change books" },
	title: "Library",
	version: "1.0.0",
});

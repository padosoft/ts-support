import {
	defineAgentApproval,
	defineApi,
	defineConventions,
	defineEndpoint,
	defineEndpointGroup,
	defineError,
	defineEvent,
	defineOperation,
	definePagination,
	defineQuery,
	defineRequest,
	defineResponse,
	defineWebhook,
} from "@padosoft/openapi";
import { openEnum } from "@padosoft/openapi/validation/zod";
import { z } from "zod";

/** The library of the sample in `padosoft/laravel-openapi`. */
const author = z
	.object({
		name: z.string().min(1).max(100),
		born: z.number().int().min(-3000).max(3000).nullable(),
	})
	.meta({ id: "Author" });

const book = z
	.object({
		id: z.string(),
		title: z.string(),
		subtitle: z.string().nullable(),
		isbn: z.string(),
		authors: z.array(author),
		tags: z.array(z.string()),
		status: openEnum(["available", "lent"]),
		published_on: z.iso.date().nullable(),
		labels: z.record(z.string(), z.string()),
		revision: z.number().int(),
	})
	.meta({ id: "Book" });

const bookPage = z
	.object({ items: z.array(book), next_cursor: z.string().nullable() })
	.meta({ id: "BookPage" });

const loan = z
	.object({
		id: z.string(),
		book_id: z.string(),
		member_id: z.string(),
		due_on: z.iso.date(),
		note: z.string().nullable(),
	})
	.meta({ id: "Loan" });

const catalog = z
	.object({ books: z.number().int(), caller: z.string().nullable() })
	.meta({ id: "CatalogStatus" });

const title = z.string().min(1).max(200);
const tags = z.array(z.string().min(1).max(30)).max(10);
const bookParams = z.object({
	book_id: z.string().regex(/^bok_[a-z0-9]+$/u),
});
const etag = z.object({ etag: z.string() });

const checksum = (isbn: string): boolean =>
	[...isbn].reduce(
		(sum, digit, index) => sum + Number(digit) * (index % 2 === 0 ? 1 : 3),
		0,
	) %
		10 ===
	0;

const alreadyLent = defineError({
	code: "book_already_lent",
	description: "Book is already lent",
	details: z.object({ due_on: z.iso.date() }),
	resolution: "Lend it again after it is returned.",
	status: 409,
});

const list = defineEndpoint({
	agent: { effect: "read", expose: true },
	description: "Lists the books one page at a time.",
	method: "GET",
	pagination: definePagination({
		limits: { default: 25, max: 100 },
		request: { cursor: "cursor", limit: "limit" },
		response: { items: "items", next: "next_cursor" },
		style: "cursor",
	}),
	path: "/",
	request: defineRequest({
		query: defineQuery(
			z.object({
				cursor: z.string().optional(),
				limit: z.coerce.number<number>().int().min(1).max(100).optional(),
				status: z.array(z.enum(["available", "lent"])).optional(),
				title: z.string().max(200).optional(),
				has_subtitle: z.coerce.boolean<boolean>().optional(),
				published_after: z.iso.date().optional(),
			}),
			{ arrays: ["status"] },
		),
	}),
	responses: {
		200: defineResponse({ body: bookPage, description: "A page of books." }),
	},
	scopes: ["books:read"],
	summary: "List books",
});

const create = defineEndpoint({
	agent: {
		describe: "Add the book {/body/title} to the library",
		effect: "write",
		expose: true,
	},
	description: "Adds a book.",
	idempotency: "required",
	method: "POST",
	path: "/",
	request: defineRequest({
		body: z.object({
			title,
			subtitle: title.nullish(),
			isbn: z
				.string()
				.regex(/^[0-9]{13}$/u)
				.refine(checksum, "The ISBN check digit is wrong."),
			authors: z.array(author).min(1).max(10),
			tags: tags.optional(),
			published_on: z.iso.date().nullish(),
			labels: z
				.record(z.string(), z.string().max(100))
				.meta({ maxProperties: 20 })
				.optional(),
		}),
	}),
	responses: {
		201: defineResponse({
			body: book,
			description: "The new book.",
			headers: z.object({ etag: z.string(), location: z.string() }),
		}),
	},
	scopes: ["books:write"],
	serverRules: ["/body/isbn"],
	summary: "Add a book",
});

const importBooks = defineEndpoint({
	actors: ["person", "service", "agent"],
	agent: {
		describe: "Import books from {/body/url}",
		effect: "write",
		expose: true,
	},
	deprecated: {
		reason: "Add books one by one.",
		replacement: "books.create",
		since: "2026-06-01",
		sunset: "2027-06-01",
	},
	description: "Imports many books at once.",
	idempotency: "required",
	method: "POST",
	operation: defineOperation({
		result: z.object({ imported: z.number().int() }),
	}),
	path: "/imports",
	request: defineRequest({
		body: z.object({
			url: z.url().max(2000),
			format: openEnum(["marc", "onix"]).check(z.maxLength(20)).optional(),
		}),
	}),
	responses: {},
	scopes: ["books:write"],
	summary: "Import books",
});

const status = defineEndpoint({
	access: "public",
	agent: { effect: "read", expose: true },
	description: "Says how many books there are.",
	method: "GET",
	path: "/status",
	responses: {
		200: defineResponse({ body: catalog, description: "The catalog." }),
	},
	summary: "Read the status",
});

const get = defineEndpoint({
	agent: { effect: "read", expose: true },
	description: "Reads one book.",
	method: "GET",
	path: "/{book_id}",
	request: defineRequest({ params: bookParams }),
	responses: {
		200: defineResponse({
			body: book,
			description: "The book.",
			headers: etag,
		}),
	},
	scopes: ["books:read"],
	summary: "Get a book",
});

const edit = defineEndpoint({
	agent: {
		describe: "Change book {/params/book_id}",
		effect: "write",
		expose: true,
	},
	concurrency: "if_match",
	description: "Changes a book.",
	method: "PATCH",
	path: "/{book_id}",
	request: defineRequest({
		body: z.object({
			title: title.optional(),
			subtitle: title.nullish(),
			tags: tags.optional(),
			published_on: z.iso.date().nullish(),
			labels: z.record(z.string(), z.string().max(100).nullable()).optional(),
		}),
		params: bookParams,
	}),
	responses: {
		200: defineResponse({
			body: book,
			description: "The book.",
			headers: etag,
		}),
	},
	scopes: ["books:write"],
	summary: "Edit a book",
});

const remove = defineEndpoint({
	agent: { expose: false, reason: "Only people and services remove books." },
	concurrency: "if_match",
	description: "Removes a book.",
	method: "DELETE",
	path: "/{book_id}",
	request: defineRequest({ params: bookParams }),
	responses: { 204: defineResponse({ description: "Removed." }) },
	scopes: ["books:delete"],
	summary: "Delete a book",
});

const lend = defineEndpoint({
	agent: {
		describe:
			"Lend book {/params/book_id} to member {/body/member_id} for {/body/days} days",
		effect: "write",
		expose: true,
	},
	description: "Lends a book to a member.",
	errors: [alreadyLent],
	idempotency: "required",
	method: "POST",
	path: "/{book_id}/loans",
	request: defineRequest({
		body: z.object({
			member_id: z.string().min(1).max(40),
			days: z.number().int().min(1).max(60),
			note: z.string().max(200).nullish(),
		}),
		headers: z.object({
			"X-Library-Branch": z.coerce.number<number>().int().min(1).optional(),
		}),
		params: bookParams,
	}),
	responses: {
		201: defineResponse({ body: loan, description: "The loan." }),
	},
	scopes: ["loans:write"],
	summary: "Lend a book",
});

const bookLent = defineEvent({
	data: z.object({
		book_id: z.string(),
		member_id: z.string(),
		due_on: z.iso.date(),
		note: z.string().max(200).nullish(),
	}),
	description: "A book was lent to a member.",
	source: "urn:library:branch:{branch}",
	type: "example.library.book.lent",
	version: 1,
});

const bookAdded = defineEvent({
	data: z.object({ book, labels: z.record(z.string(), z.string()).optional() }),
	description: "A book was added to the catalog.",
	source: "urn:library:catalog",
	type: "example.library.book.added",
	version: 1,
});

export const laravelLibrary = defineApi({
	agentApproval: defineAgentApproval({
		body: z.object({
			object: z.literal("proposal"),
			id: z.string(),
			status: z.string(),
			description: z.string(),
		}),
	}),
	conventions: defineConventions({
		codeCase: "snake_case",
		errorTypeBase: "https://library.example/errors/",
		fieldCase: "snake_case",
	}),
	description: "A small library.",
	events: [bookLent],
	groups: [
		defineEndpointGroup({
			description: "The books of the library.",
			endpoints: {
				list,
				create,
				import: importBooks,
				status,
				get,
				edit,
				delete: remove,
				lend,
			},
			id: "books",
			path: "/books",
			title: "Books",
		}),
	],
	scopes: {
		"books:delete": "Remove books",
		"books:read": "Read books",
		"books:write": "Change books",
		"loans:write": "Lend books",
	},
	title: "Library",
	version: "1.0.0",
	webhooks: [
		defineWebhook({
			description: "Sent to catalogs that list the books of the library.",
			event: bookAdded,
		}),
	],
});

/** What the generator cannot take from the definition. */
export const laravelLibraryOptions = {
	classNames: { "books.status": "GetStatus" },
	namespace: "Padosoft\\OpenApi\\Tests\\Fixtures\\Generated",
	ruleNames: { "books.create": { "/body/isbn": "isbn_checksum" } },
	subjects: {
		"books.delete": { kind: "book", parameter: "book_id" },
		"books.edit": { kind: "book", parameter: "book_id" },
	},
} as const;

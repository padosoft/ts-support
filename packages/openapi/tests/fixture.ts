import { minLength, number, object, optional, pipe, string } from "valibot";
import { z } from "zod";

import {
	defineApi,
	defineBinary,
	defineEndpoint,
	defineEndpointGroup,
	defineError,
	defineExample,
	defineQuery,
	defineRequest,
	defineResponse,
} from "../src/index";

export const noteSchema = z.object({ id: z.string(), text: z.string() });

export const noteNotFound = defineError({
	code: "noteNotFound",
	description: "The note does not exist.",
	details: z.object({ id: z.string() }),
	resolution: "List the notes again.",
	status: 404,
});

export const readOnly = defineError({
	code: "readOnly",
	description: "Notes are read only.",
	resolution: "Retry later.",
	status: 409,
});

export const listNotes = defineEndpoint({
	agent: { effect: "read", expose: true },
	description: "Lists the notes.",
	method: "GET",
	path: "/",
	request: defineRequest({
		query: defineQuery(
			z.object({
				limit: z.coerce.number<number>().default(10),
				tags: z.array(z.string()).optional(),
			}),
			{ arrays: ["tags"] },
		),
	}),
	responses: {
		200: defineResponse({
			body: z.object({ items: z.array(noteSchema) }),
			description: "The notes.",
			examples: [
				defineExample(z.object({ items: z.array(noteSchema) }), {
					name: "One note",
					value: { items: [{ id: "a", text: "Hello" }] },
				}),
			],
		}),
	},
	summary: "List notes",
});

export const updateNote = defineEndpoint({
	agent: { effect: "write", expose: true },
	description: "Replaces the text of a note.",
	errors: [noteNotFound],
	method: "PUT",
	path: "/{id}",
	request: defineRequest({
		body: z.object({ text: z.string().min(1) }),
		params: z.object({ id: z.string() }),
	}),
	responses: {
		200: defineResponse({ body: noteSchema, description: "The new note." }),
		204: defineResponse({ description: "Nothing changed." }),
	},
	scopes: ["write"],
	summary: "Update a note",
});

export const downloadNote = defineEndpoint({
	agent: { expose: false },
	description: "Downloads a note as text.",
	method: "GET",
	path: "/{id}/file",
	request: defineRequest({ params: z.object({ id: z.string() }) }),
	responses: {
		200: defineResponse({
			body: defineBinary({ contentTypes: ["text/plain"] }),
			description: "The file.",
		}),
	},
	summary: "Download a note",
});

/** The same kind of endpoint written with Valibot. */
export const createTag = defineEndpoint({
	agent: { expose: false },
	description: "Creates a tag.",
	method: "POST",
	path: "/",
	request: defineRequest({
		body: object({
			name: pipe(string(), minLength(2)),
			weight: optional(number(), 1),
		}),
	}),
	responses: {
		201: defineResponse({
			body: object({ name: string(), weight: number() }),
			description: "The tag.",
		}),
	},
	summary: "Create a tag",
});

export const tagEndpoints = defineEndpointGroup({
	description: "Tags of the notes.",
	endpoints: { create: createTag },
	id: "tags",
	path: "/tags",
	title: "Tags",
});

export const noteEndpoints = defineEndpointGroup({
	description: "Personal notes.",
	endpoints: { download: downloadNote, list: listNotes, update: updateNote },
	errors: [readOnly],
	groups: [tagEndpoints],
	id: "notes",
	path: "/notes",
	scopes: ["read"],
	title: "Notes",
});

export const contract = defineApi({
	description: "A small API for tests.",
	groups: [noteEndpoints],
	scopes: { read: "Read notes", write: "Change notes" },
	title: "Notes",
	version: "1.0.0",
});

/** Contains itself, with a list. */
export const treeSchema = z.object({
	get children() {
		return z.array(treeSchema);
	},
});

/** Contains itself, with an optional field. */
export const chainSchema = z.object({
	get next() {
		return chainSchema.optional();
	},
});

/** Path parameters with a name, which JSON Schema writes as a reference. */
export const namedParamsSchema = z
	.object({ id: z.string() })
	.meta({ id: "NamedParams" });

export const optionalBodySchema = z.object({ text: z.string() }).optional();

const edge = {
	agent: { expose: false },
	description: "x",
	summary: "x",
} as const;
const answer = defineResponse({
	body: z.object({ ran: z.string() }),
	description: "x",
});

/** Endpoints that are easy to confuse. `anyTag` comes before `archive` on purpose. */
export const edgeContract = defineApi({
	description: "x",
	groups: [
		defineEndpointGroup({
			description: "x",
			endpoints: {
				anyTag: defineEndpoint({
					...edge,
					method: "GET",
					path: "/{id}/{tag}",
					request: defineRequest({
						params: z.object({ id: z.string(), tag: z.string() }),
					}),
					responses: { 200: answer },
				}),
				archive: defineEndpoint({
					...edge,
					method: "GET",
					path: "/{id}/archive",
					request: defineRequest({ params: z.object({ id: z.string() }) }),
					responses: { 200: answer },
				}),
				clear: defineEndpoint({
					...edge,
					method: "DELETE",
					path: "/",
					responses: { 200: answer },
				}),
				measure: defineEndpoint({
					...edge,
					method: "POST",
					path: "/",
					request: defineRequest({
						body: z.object({ text: z.string() }).optional(),
					}),
					responses: {
						200: defineResponse({
							body: z.object({
								size: z.string().transform((text) => text.length),
							}),
							description: "x",
						}),
					},
				}),
				remove: defineEndpoint({
					...edge,
					method: "DELETE",
					path: "/{id}",
					request: defineRequest({ params: z.object({ id: z.string() }) }),
					responses: { 200: answer },
				}),
				upload: defineEndpoint({
					...edge,
					method: "PUT",
					path: "/",
					request: defineRequest({
						body: defineBinary({
							contentTypes: ["application/octet-stream", "image/png"],
						}),
					}),
					responses: { 200: answer },
				}),
			},
			id: "edge",
			path: "/edge",
			title: "x",
		}),
	],
	title: "x",
	version: "1",
});

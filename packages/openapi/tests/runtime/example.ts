import { z } from "zod";
import type { EndpointInfo } from "../../src/index";
import {
	defineApi,
	defineEndpoint,
	defineEndpointGroup,
	defineError,
	defineExample,
	defineRequest,
	defineResponse,
} from "../../src/index";
import { createImplementer, implement } from "../../src/server/index";

const noteSchema = z.object({
	id: z.string().meta({ description: "Id of the note." }),
	text: z.string().meta({ description: "Text of the note." }),
});

const noteNotFound = defineError({
	code: "noteNotFound",
	description: "The note does not exist.",
	resolution: "List the notes and use one of their ids.",
	status: 404,
});

const getNote = defineEndpoint({
	// Anyone may read a note; without this, the caller must be signed in.
	access: "public",
	agent: { effect: "read", expose: true },
	description: "Returns one note. Use it when you already have its id.",
	errors: [noteNotFound],
	method: "GET",
	path: "/{id}",
	request: defineRequest({ params: z.object({ id: z.string() }) }),
	responses: {
		200: defineResponse({
			body: noteSchema,
			description: "The note.",
			examples: [
				defineExample(noteSchema, {
					name: "A note",
					value: { id: "a", text: "Hello" },
				}),
			],
		}),
	},
	summary: "Get a note",
});

const noteEndpoints = defineEndpointGroup({
	description: "Short texts.",
	endpoints: { get: getNote },
	id: "notes",
	path: "/notes",
	title: "Notes",
});

export const contract = defineApi({
	description: "Keeps notes.",
	groups: [noteEndpoints],
	title: "Notes",
	version: "1",
});

type GetNote = EndpointInfo<typeof noteEndpoints, "get">;

export type Params = GetNote["request"]["params"];
export type Note = GetNote["response"][200]["body"];
export type Missing = GetNote["error"]["noteNotFound"]["body"];

interface Context {
	readonly notes: ReadonlyMap<string, string>;
}

const api = createImplementer<Context>()(contract);

const getNoteHandler = api.handler(
	"notes.get",
	({ context, fail, input, reply }) => {
		const { id } = input.params;
		const text = context.notes.get(id);
		return text === undefined ? fail("noteNotFound") : reply(200, { id, text });
	},
);

export const server = implement(contract, [getNoteHandler], {
	createContext: () => ({ notes: new Map([["a", "Hello"]]) }),
	onError: (error) => {
		throw error;
	},
});

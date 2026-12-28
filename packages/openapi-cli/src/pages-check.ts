import type { Page } from "./pages";

/** A code of `openapi check`. */
export type CheckCode =
	| "agent_effect_mismatch"
	| "assumed_subject"
	| "closed_enum_response"
	| "code_case"
	| "endpoints_per_file"
	| "field_case"
	| "invalid_allow"
	| "invalid_description"
	| "invalid_example"
	| "invalid_summary"
	| "missing_agent_describe"
	| "missing_array_limit"
	| "missing_concurrency"
	| "missing_endpoint_file"
	| "missing_example"
	| "missing_field_description"
	| "missing_handler_file"
	| "missing_idempotency"
	| "missing_page_field"
	| "missing_page_limit"
	| "missing_scopes"
	| "missing_text_limit"
	| "name_clash"
	| "opaque_rule"
	| "opaque_rules_unchecked"
	| "outdated_generated_file"
	| "personal_email_in_example"
	| "placeholder_text"
	| "query_array_not_declared"
	| "reserved_name"
	| "response_not_plain_json"
	| "response_shape_changes"
	| "secret_in_example"
	| "singular_collection"
	| "stale_generated_file"
	| "unbounded_list"
	| "undeclared_scope"
	| "unknown_describe_pointer"
	| "unknown_endpoint_file"
	| "unknown_event_file"
	| "unknown_handler_file"
	| "unknown_subject"
	| "unknown_touched_endpoint"
	| "unmarked_outside_text"
	| "unsupported_by_client"
	| "unsupported_by_php"
	| "unused_allow"
	| "verb_in_path";

/** The pages of the codes that `openapi check` reports. */
export const CHECK_PAGES: Readonly<Record<CheckCode, Page>> = {
	agent_effect_mismatch: {
		about: "The agent effect does not fit the method: `read` is for GET only.",
		wrong: 'method: "POST", agent: { expose: true, effect: "read" }',
		right:
			'method: "POST", agent: { expose: true, effect: "write", describe: "Add the note {/body/text}" }',
	},
	assumed_subject: {
		about:
			"`If-Match` is compared with the revision of one record, which the Laravel server guesses from the path. Confirm it, or name the right one.",
		wrong: 'PATCH "/books/{book_id}/cover" with concurrency, and no `subjects`',
		right:
			'laravelServer({ subjects: { "books.cover": { kind: "cover", parameter: "book_id" } } })',
	},
	closed_enum_response: {
		about:
			"An answer lists fixed values. Adding one later breaks callers, so say that the list may grow.",
		wrong: 'status: z.enum(["draft", "published"])',
		right: 'status: openEnum(["draft", "published"])',
	},
	code_case: {
		about: "An error code does not use the case of the conventions.",
		wrong: 'codeCase: "snake_case" … defineError({ code: "noteNotFound" })',
		right: 'defineError({ code: "note_not_found" })',
	},
	endpoints_per_file: {
		about:
			"Each `<name>.endpoint.ts` defines one endpoint, and no other file does.",
		wrong: "notes.endpoint.ts with two defineEndpoint calls",
		right: "list.endpoint.ts and get.endpoint.ts, one call each",
	},
	field_case: {
		about: "A field name does not use the case of the conventions.",
		wrong: 'fieldCase: "snake_case" … z.object({ createdAt: z.string() })',
		right: "z.object({ created_at: z.string() })",
	},
	invalid_allow: {
		about: "An `allow` entry needs a known code and a reason.",
		wrong: 'allow: [{ code: "missing_concurrency", reason: "" }]',
		right:
			'allow: [{ code: "missing_concurrency", reason: "Deleting twice is harmless." }]',
	},
	invalid_description: {
		about: "The description is empty or only repeats the summary.",
		wrong: 'summary: "Get a note", description: "Get a note"',
		right:
			'description: "Returns one note. Use it when you already have its id."',
	},
	invalid_example: {
		about: "An example does not match the schema it illustrates.",
		wrong: "body: z.object({ id: z.string() }) … value: { id: 1 }",
		right: 'value: { id: "a" }',
	},
	invalid_summary: {
		about: "The summary is a short sentence without a final dot.",
		wrong: 'summary: "Gets a note."',
		right: 'summary: "Get a note"',
	},
	missing_agent_describe: {
		about:
			"A person who approves an agent's action reads one sentence about it.",
		wrong: 'agent: { expose: true, effect: "write" }',
		right:
			'agent: { expose: true, effect: "write", describe: "Delete the note {/params/id}" }',
	},
	missing_array_limit: {
		about: "A list that callers send has no largest length.",
		wrong: "tags: z.array(z.string().max(30))",
		right: "tags: z.array(z.string().max(30)).max(20)",
	},
	missing_concurrency: {
		about:
			"A change or delete based on an old version must be refused, or it silently removes other work.",
		wrong: 'method: "PATCH", path: "/{id}"',
		right: 'method: "PATCH", path: "/{id}", concurrency: "if_match"',
	},
	missing_endpoint_file: {
		about: "An endpoint of the API has no file in the expected place.",
		wrong: "notes.get defined inside api.ts",
		right: "endpoints/notes/get.endpoint.ts",
	},
	missing_example: {
		about: "A response has no example. Docs and the mock server use it.",
		wrong: 'defineResponse({ body: note, description: "The note." })',
		right:
			'defineResponse({ body: note, description: "The note.", examples: [defineExample(note, { name: "A note", value: { id: "a" } })] })',
	},
	missing_field_description: {
		about: "An input field does not say what it means to the caller.",
		wrong: "body: z.object({ angle: z.string() })",
		right:
			'body: z.object({ angle: z.string().describe("Point of view of the story.") })',
	},
	missing_handler_file: {
		about: "An endpoint has no handler file in the expected place.",
		wrong: "all handlers in server.ts",
		right: "handlers/notes/get.handler.ts",
	},
	missing_idempotency: {
		about:
			"A POST that creates or starts something must not act twice when a caller retries.",
		wrong: 'method: "POST", responses: { 201: … }',
		right: 'method: "POST", idempotency: "required", responses: { 201: … }',
	},
	missing_page_field: {
		about:
			"A paged endpoint lacks a query or response field that its pagination names.",
		wrong: "pagination: cursorPages … query: z.object({ limit: z.int() })",
		right: "query: z.object({ cursor: z.string().optional(), limit: z.int() })",
	},
	missing_page_limit: {
		about: "A paged endpoint does not say the largest page.",
		wrong: "limit: z.coerce.number()",
		right:
			"limit: z.coerce.number().int().min(1).max(100), or limits in definePagination",
	},
	missing_scopes: {
		about:
			'Every endpoint says who may call it: `scopes`, `actors`, or `access: "public"` for anybody.',
		wrong: 'defineEndpoint({ path: "/", … })',
		right: 'defineEndpoint({ scopes: ["notes:read"], path: "/", … })',
	},
	missing_text_limit: {
		about: "A text that callers send has no largest length.",
		wrong: "title: z.string()",
		right: "title: z.string().max(200)",
	},
	opaque_rule: {
		about:
			"A custom rule cannot be written in JSON Schema, so a PHP server would not check it.",
		wrong: "name: z.string().refine(isFree)",
		right:
			'name: z.string().regex(/^[a-z]+$/), or serverRules: ["/body/name"] and implement it in PHP too',
	},
	opaque_rules_unchecked: {
		about:
			"Custom rules of this schema library cannot be found, and a PHP target is configured.",
		wrong: 'languages: ["php"] with a schema library that has no adapter',
		right: "adapters: [myLibraryAdapter] in openapi.config.ts",
	},
	outdated_generated_file: {
		about: "A generated file does not match the definitions.",
		wrong: "editing a definition and not generating",
		right: "openapi generate",
	},
	personal_email_in_example: {
		about: "Examples are published, so they hold no real address.",
		wrong: 'value: { email: "jane.doe@company.com" }',
		right: 'value: { email: "ada@example.com" }',
	},
	placeholder_text: {
		about: "A TODO from a template is still there.",
		wrong: 'description: "TODO"',
		right: 'description: "Archives a note. It stays readable."',
	},
	query_array_not_declared: {
		about: "A query parameter that is a list must be declared as one.",
		wrong: "query: z.object({ tags: z.array(z.string()) })",
		right:
			'query: defineQuery(z.object({ tags: z.array(z.string()) }), { arrays: ["tags"] })',
	},
	name_clash: {
		about:
			"Two names of the definition become one name, or one file, in generated code. Files that differ only in case count as one.",
		wrong: "groups booksReviews and books.reviews, which get one class",
		right: "give one of them another name",
	},
	reserved_name: {
		about: "A name is used by the generated code itself.",
		wrong: "endpoints: { constructor: getConstructor }",
		right: "endpoints: { getBuilder: getBuilder }",
	},
	unknown_subject: {
		about:
			"An endpoint with `concurrency` needs the record it changes, and it cannot be told.",
		wrong: 'PUT "/settings" with concurrency, and no `subjects`',
		right:
			'laravelServer({ subjects: { "settings.replace": { kind: "setting", parameter: "id" } } }) with the path "/settings/{id}"',
	},
	unsupported_by_php: {
		about:
			"The definition is valid, but the Laravel server cannot serve it: for example a stream, a file, offset pages or cookies.",
		wrong: "pagination by offset",
		right: "pagination by cursor",
	},
	unsupported_by_client: {
		about:
			"The definition is valid, but the generated client cannot call it: a stream that is not a plain GET, or a read with `concurrency`.",
		wrong: 'method: "POST", stream: defineStream({ events })',
		right: 'method: "GET", stream: defineStream({ events })',
	},
	unknown_touched_endpoint: {
		about: "`touches` of an event names an endpoint that does not exist.",
		wrong: 'touches: ["notes.lsit"]',
		right: 'touches: ["notes.list"]',
	},
	response_not_plain_json: {
		about: "A response holds values that JSON cannot carry.",
		wrong: "body: z.object({ at: z.date() })",
		right: "body: z.object({ at: z.iso.datetime() })",
	},
	response_shape_changes: {
		about:
			"A response schema accepts one shape and returns another, so client types would be false.",
		wrong: "body: z.object({ size: z.number().default(1) })",
		right: "body: z.object({ size: z.number() })",
	},
	secret_in_example: {
		about: "An example holds something that looks like a real secret.",
		wrong: 'value: { apiKey: "sk_live_…" }',
		right: 'value: { apiKey: "your-api-key" }',
	},
	singular_collection: {
		about: "The path of a collection is a plural noun.",
		wrong: 'path: "/note/{id}"',
		right: 'path: "/notes/{id}"',
	},
	stale_generated_file: {
		about: "A generated file is no longer produced.",
		wrong: "removing a group and keeping its client file",
		right: "openapi generate, or delete a file that it does not remove",
	},
	unbounded_list: {
		about: "A list in an answer has no pages and no largest length.",
		wrong: "200: z.object({ items: z.array(note) })",
		right: "pagination: cursorPages, or z.array(note).max(50)",
	},
	undeclared_scope: {
		about: "A scope is used but the API does not say what it means.",
		wrong: 'scopes: ["notes:read"] with no such key in defineApi',
		right: 'defineApi({ scopes: { "notes:read": "Read notes" }, … })',
	},
	unknown_describe_pointer: {
		about: "`describe` points at a value that the input does not have.",
		wrong: 'describe: "Delete {/params/noteId}" with params { id }',
		right: 'describe: "Delete {/params/id}"',
	},
	unknown_endpoint_file: {
		about: "An endpoint file belongs to no endpoint of the API.",
		wrong: "endpoints/notes/old.endpoint.ts not listed in the group",
		right: "add it to the group, or delete it",
	},
	unknown_event_file: {
		about: "An event file belongs to no event of the API.",
		wrong: "events/note-saved.event.ts not listed in `events` of defineApi",
		right: "list it in `events`, or delete the file",
	},
	unknown_handler_file: {
		about: "A handler file belongs to no endpoint of the API.",
		wrong: "handlers/notes/old.handler.ts",
		right: "delete it, or add its endpoint",
	},
	unmarked_outside_text: {
		about:
			"An answer carries text written by others. Agents must treat it as data.",
		wrong:
			'agent: { expose: true, effect: "read" } with a body: untrustedText()',
		right: 'agent: { expose: true, effect: "read", untrustedContent: true }',
	},
	unused_allow: {
		about: "An `allow` entry silences nothing any more.",
		wrong: "keeping the entry after the problem is fixed",
		right: "delete the entry",
	},
	verb_in_path: {
		about:
			"The method says what happens; the path names things. List real actions in `actions`.",
		wrong: 'method: "POST", path: "/notes/create"',
		right:
			'method: "POST", path: "/notes", or actions: ["archive"] for /notes/{id}/archive',
	},
};

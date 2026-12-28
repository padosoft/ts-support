import type { Page } from "./pages";

/** A code of `openapi diff`. */
export type DiffCode =
	| "access_closed"
	| "access_opened"
	| "actor_removed"
	| "agent_access_removed"
	| "agent_effect_widened"
	| "agent_exposed"
	| "body_added_required"
	| "body_kind_changed"
	| "body_removed"
	| "cannot_compare"
	| "code_case_changed"
	| "concurrency_added"
	| "concurrency_removed"
	| "content_type_added"
	| "content_type_removed"
	| "endpoint_removed"
	| "endpoint_renamed"
	| "enum_value_added"
	| "enum_value_removed"
	| "event_removed"
	| "event_source_changed"
	| "error_code_removed"
	| "error_status_changed"
	| "field_added_required"
	| "field_made_nullable"
	| "field_made_optional"
	| "field_made_required"
	| "field_no_longer_nullable"
	| "field_removed"
	| "idempotency_removed"
	| "idempotency_required"
	| "limit_loosened"
	| "limit_tightened"
	| "method_changed"
	| "path_changed"
	| "response_status_added"
	| "response_status_removed"
	| "scope_added"
	| "stability_lowered"
	| "stream_event_added"
	| "stream_event_removed"
	| "sunset_moved_earlier"
	| "type_changed"
	| "unknown_fields_rejected"
	| "variant_added"
	| "variant_removed"
	| "webhook_removed"
	| "approval_follow_changed"
	| "default_changed"
	| "error_type_base_changed"
	| "operation_removed"
	| "pagination_changed"
	| "pagination_removed"
	| "server_rule_added"
	| "untrusted_content_unmarked";

/** The pages of the codes that `openapi diff` reports. */
export const DIFF_PAGES: Readonly<Record<DiffCode, Page>> = {
	approval_follow_changed: {
		about:
			"Clients read a proposal by the names of `follow`. A change or removal leaves them waiting.",
		wrong: 'follow: { status: "status" } becomes { status: "state" }',
		right: "keep the names until the next major version",
	},
	default_changed: {
		about:
			"A warning: the same call is still accepted, but a value it leaves out, or the size of a page, is now another one.",
		wrong: "z.boolean().default(true) becomes default(false) in a request",
		right: "keep the default, or add a field with another name",
	},
	error_type_base_changed: {
		about:
			"The `type` address of every error changed, and callers may compare it.",
		wrong: 'errorTypeBase: "https://a.example/" becomes "https://b.example/"',
		right: "keep the old base until the next major version",
	},
	operation_removed: {
		about: "The call no longer starts work that a client can wait for.",
		wrong: "remove `operation` from a released endpoint",
		right: "add a new endpoint beside it",
	},
	pagination_changed: {
		about: "Clients walk the pages by these names.",
		wrong: 'response: { items: "items" } becomes { items: "rows" }',
		right: "keep the names, or add a new endpoint",
	},
	pagination_removed: {
		about:
			"The list is no longer read page by page, and clients that walk it stop.",
		wrong: "remove `pagination` from a released endpoint",
		right: "keep it, or add a new endpoint",
	},
	server_rule_added: {
		about: "The server now refuses values that it took before.",
		wrong: 'serverRules: [] becomes ["/body/code"]',
		right: "apply the rule to a new endpoint or field",
	},
	untrusted_content_unmarked: {
		about:
			"Agents are no longer told that the answer holds text written by others.",
		wrong: "remove `untrustedContent: true`",
		right: "keep it while outside text can be in the answer",
	},
	access_closed: {
		about:
			"A public endpoint now wants callers to sign in. Callers without credentials are refused.",
		wrong: 'remove access: "public" from a released endpoint',
		right: "add a protected endpoint beside it",
	},
	access_opened: {
		about:
			"Anybody may now call the endpoint, signed in or not. A person must agree.",
		wrong: 'add access: "public" without asking',
		right: "keep `scopes`, unless a person wants it open",
	},
	event_removed: {
		about:
			"An event, or one version of it, is gone. Receivers that wait for it get nothing.",
		wrong: "change version: 1 to 2 in the definition",
		right: "keep version 1 and add version 2 beside it",
	},
	event_source_changed: {
		about:
			"Receivers tell events apart by `source` and `id`, so another source is another event.",
		wrong: 'change source: "urn:example:notes" in a released version',
		right: "add the next version with the new source, beside the old one",
	},
	webhook_removed: {
		about: "An event that was sent to receivers is not sent any more.",
		wrong: "webhooks: [noteSavedHook] becomes []",
		right: "keep the webhook until every subscriber has moved",
	},
	actor_removed: {
		about: "A kind of caller may no longer call the endpoint.",
		wrong: 'actors: ["person", "service"] becomes ["person"]',
		right: "keep the actor until the next major version",
	},
	agent_access_removed: {
		about: "Agents could call the endpoint and are now refused.",
		wrong: "agent: { expose: true, … } becomes { expose: false }",
		right: "deprecate the endpoint with a sunset date first",
	},
	agent_effect_widened: {
		about: "An endpoint that agents used to read now changes data. Ask first.",
		wrong: 'effect: "read" becomes "write" without a second look',
		right: "add a new endpoint for the change",
	},
	agent_exposed: {
		about:
			"A writing endpoint becomes visible to agents. A person must decide that.",
		wrong: "expose: false becomes true in passing",
		right: "ask, then add describe and tell reviewers",
	},
	body_added_required: {
		about: "Callers that send no body are now refused.",
		wrong: "a new required body",
		right: "a body whose schema is optional",
	},
	body_kind_changed: {
		about: "The body changed between JSON, file, stream and none.",
		wrong: "a JSON answer becomes a file",
		right: "add a new endpoint for the file",
	},
	body_removed: {
		about: "A body that callers send or read is gone.",
		wrong: "removing the response body",
		right: "keep it, and deprecate the endpoint",
	},
	cannot_compare: {
		about:
			"The tool cannot judge this change, so it does not call it compatible.",
		wrong: "changing one regular expression into another",
		right:
			"keep the old rule, or release a new major version after checking by hand",
	},
	code_case_changed: {
		about: "Every error code is renamed, and callers branch on codes.",
		wrong: 'codeCase: "camelCase" becomes "snake_case"',
		right: "change it only in a new major version",
	},
	concurrency_added: {
		about: "Callers must now send `If-Match`, or get 428.",
		wrong: 'adding concurrency: "if_match" to a released endpoint',
		right: "set it when the endpoint is new, or in a new major version",
	},
	concurrency_removed: {
		about: "A stale edit is no longer refused.",
		wrong: 'removing concurrency: "if_match"',
		right: "keep it",
	},
	content_type_added: {
		about: "Callers may now receive a type they cannot read.",
		wrong: "an answer adds application/zip",
		right: "add a new endpoint, or choose the type by a query parameter",
	},
	content_type_removed: {
		about: "A type that callers send is refused now.",
		wrong: "dropping image/png from an upload",
		right: "keep accepting it",
	},
	endpoint_removed: {
		about:
			"Callers lose the endpoint. It may go after its sunset date, or in a new major version.",
		wrong: "deleting an endpoint",
		right:
			'deprecated: { since: "2026-01-10", sunset: "2026-07-01", replacement: "notes.list", reason: "…" }',
	},
	endpoint_renamed: {
		about: "Generated clients call endpoints by id.",
		wrong: "renaming the key `get` to `read`",
		right: "keep the key",
	},
	enum_value_added: {
		about: "Callers that expect only the old values do not know the new one.",
		wrong: 'z.enum(["a"]) in an answer becomes z.enum(["a", "b"])',
		right: 'openEnum(["a"]) from the first release',
	},
	enum_value_removed: {
		about: "A value that callers send is refused now.",
		wrong: 'z.enum(["a", "b"]) in a request becomes z.enum(["a"])',
		right: "keep accepting the value",
	},
	error_code_removed: {
		about:
			"A code that callers may branch on is no longer listed. Check that nothing sends it in another form.",
		wrong: "renaming an error code",
		right: "keep the code",
	},
	error_status_changed: {
		about: "The same error code now has another status.",
		wrong: "status: 404 becomes 410",
		right: "add a new error",
	},
	field_added_required: {
		about: "Callers that do not send the new field are refused.",
		wrong: "title: z.string() added to a request",
		right: "title: z.string().optional()",
	},
	field_made_nullable: {
		about: "Callers may now receive `null` where they never did.",
		wrong: "name: z.string() becomes z.string().nullable() in an answer",
		right: "add a new field",
	},
	field_made_optional: {
		about: "Callers may no longer receive a field they rely on.",
		wrong: "name: z.string() becomes .optional() in an answer",
		right: "keep sending it",
	},
	field_made_required: {
		about: "Callers that leave the field out are refused.",
		wrong: "tag: z.string().optional() becomes required in a request",
		right: "give the field a default in the handler",
	},
	field_no_longer_nullable: {
		about: "Callers that send `null` are refused.",
		wrong: "removing .nullable() from a request field",
		right: "keep accepting null",
	},
	field_removed: {
		about: "A field that callers send or read is gone or renamed.",
		wrong: "renaming `text` to `body`",
		right: "add `body`, keep `text`, and remove it in a new major version",
	},
	idempotency_removed: {
		about: "A retried request may now act twice.",
		wrong: 'removing idempotency: "required"',
		right: "keep it",
	},
	idempotency_required: {
		about: "Callers must now send `Idempotency-Key`.",
		wrong: 'adding idempotency: "required" to a released endpoint',
		right: 'idempotency: "optional"',
	},
	limit_loosened: {
		about:
			"Answers may now hold values beyond a limit callers relied on. A warning.",
		wrong: "max(100) becomes max(1000) in an answer",
		right: "check that callers can take longer values",
	},
	limit_tightened: {
		about: "Values that were accepted are refused now.",
		wrong: "max(200) becomes max(100) in a request",
		right: "keep the old limit",
	},
	method_changed: {
		about: "Callers use the old method.",
		wrong: 'method: "PUT" becomes "PATCH"',
		right: "add a new endpoint and deprecate the old one",
	},
	path_changed: {
		about: "Callers use the old path.",
		wrong: 'path: "/notes" becomes "/memos"',
		right: "add a new endpoint and deprecate the old one",
	},
	response_status_added: {
		about: "Callers do not expect this status.",
		wrong: "an endpoint that answered 200 may now answer 202",
		right: "add a new endpoint",
	},
	response_status_removed: {
		about: "Callers wait for a status that no longer comes.",
		wrong: "200 becomes 201",
		right: "keep the status",
	},
	scope_added: {
		about: "Callers without the new permission are refused.",
		wrong: 'adding scopes: ["notes:admin"] to a released endpoint',
		right: "ask first; add a new endpoint if only some callers need it",
	},
	stability_lowered: {
		about: "A stable endpoint became `preview`.",
		wrong: 'stability: "stable" becomes "preview"',
		right: "add a preview endpoint beside the stable one",
	},
	stream_event_added: {
		about: "Callers must ignore event names they do not know. A warning.",
		wrong: "assuming every caller ignores a new event",
		right: "check the callers, then add it",
	},
	stream_event_removed: {
		about: "Callers wait for an event that no longer comes.",
		wrong: "removing the `done` event",
		right: "keep sending it",
	},
	sunset_moved_earlier: {
		about: "Callers planned with the announced date.",
		wrong: "sunset 2026-12-01 becomes 2026-06-01",
		right: "keep the date or move it later",
	},
	type_changed: {
		about: "A value changed its type.",
		wrong: "count: z.string() becomes z.number()",
		right: "add a new field with the new type",
	},
	unknown_fields_rejected: {
		about: "Requests with extra fields are refused now.",
		wrong: 'unknownFields: "ignore" becomes "reject"',
		right: "change it only in a new major version",
	},
	variant_added: {
		about: "Answers may now have a shape that callers do not handle.",
		wrong: "a union in an answer gets a third shape",
		right: "add a new field or endpoint",
	},
	variant_removed: {
		about: "A shape that callers send is refused now.",
		wrong: "a union in a request loses a shape",
		right: "keep accepting it",
	},
};

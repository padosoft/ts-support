import { z } from "zod";

import {
	defineAgentApproval,
	defineApi,
	defineConventions,
	defineEndpoint,
	defineEndpointGroup,
	defineOperation,
	definePagination,
	defineRequest,
	defineResponse,
	defineStream,
} from "../src/index";
import { type Actor, createImplementer } from "../src/server/index";

export const cursorPages = definePagination({
	limits: { default: 2, max: 10 },
	request: { cursor: "cursor", limit: "limit" },
	response: { items: "items", next: "next_cursor" },
	style: "cursor",
});

export const conventions = defineConventions({
	codeCase: "snake_case",
	errorTypeBase: "https://docs.example/errors",
	fieldCase: "snake_case",
	pagination: cursorPages,
	unknownFields: "reject",
});

const note = z.object({ revision: z.int(), text: z.string() });
export const proposal = z.object({
	object: z.literal("proposal"),
	operation_url: z.string().nullable(),
	status: z.enum(["pending", "approved", "rejected"]),
	summary: z.string(),
});
const params = z.object({ note_id: z.string() });

const create = defineEndpoint({
	agent: {
		describe: "Add the note {/body/text}",
		effect: "write",
		expose: true,
	},
	description: "Adds a note.",
	idempotency: "required",
	method: "POST",
	path: "/",
	request: defineRequest({
		body: z.object({ text: z.string().min(1) }),
	}),
	responses: { 201: defineResponse({ body: note, description: "The note." }) },
	summary: "Add a note",
});

const list = defineEndpoint({
	agent: { effect: "read", expose: true },
	description: "Lists notes.",
	method: "GET",
	pagination: cursorPages,
	path: "/",
	request: defineRequest({
		query: z.object({
			cursor: z.string().optional(),
			limit: z.coerce.number<number>().optional(),
			tag: z.string().optional(),
		}),
	}),
	responses: {
		200: defineResponse({
			body: z.object({
				items: z.array(note),
				next_cursor: z.string().nullable(),
			}),
			description: "A page.",
		}),
	},
	summary: "List notes",
});

const update = defineEndpoint({
	agent: { effect: "write", expose: true },
	concurrency: "if_match",
	deprecated: {
		reason: "Too coarse.",
		replacement: "notes.patch",
		since: "2026-01-01",
		sunset: "2027-01-01",
	},
	description: "Replaces the text of a note.",
	method: "PATCH",
	path: "/{note_id}",
	request: defineRequest({ body: z.object({ text: z.string() }), params }),
	responses: {
		200: defineResponse({
			body: note,
			description: "The note.",
			headers: z.object({ etag: z.string() }),
		}),
	},
	summary: "Update a note",
});

const decide = defineEndpoint({
	actors: ["person"],
	agent: { expose: false },
	description: "Approves a note.",
	method: "POST",
	path: "/{note_id}/approve",
	request: defineRequest({ params }),
	responses: { 204: defineResponse({ description: "Done." }) },
	summary: "Approve a note",
});

const hidden = defineEndpoint({
	agent: { expose: false },
	description: "Deletes a note.",
	method: "DELETE",
	path: "/{note_id}",
	request: defineRequest({ params }),
	responses: { 204: defineResponse({ description: "Done." }) },
	summary: "Delete a note",
});

const render = defineEndpoint({
	agent: { effect: "write", expose: true },
	description: "Renders a note as a video.",
	method: "POST",
	operation: defineOperation({ result: z.object({ url: z.string() }) }),
	path: "/{note_id}/renders",
	request: defineRequest({ params }),
	responses: {},
	summary: "Render a note",
});

const watch = defineEndpoint({
	agent: { expose: false },
	description: "Follows changes.",
	method: "GET",
	path: "/changes",
	responses: {},
	stream: defineStream({ events: { changed: note } }),
	summary: "Watch notes",
});

export const notes = defineEndpointGroup({
	description: "Notes.",
	endpoints: { create, decide, list, remove: hidden, render, update, watch },
	id: "notes",
	path: "/notes",
	title: "Notes",
});

export const featureApi = defineApi({
	agentApproval: defineAgentApproval({
		body: proposal,
		follow: {
			approved: "approved",
			operation: "operation_url",
			pending: "pending",
			status: "status",
		},
	}),
	conventions,
	description: "Every feature.",
	groups: [notes],
	title: "Features",
	version: "1",
});

export interface Context {
	/** Handler runs, to see what really happened. */
	readonly runs: string[];
	/** When set, `create` waits for it. */
	gate?: Promise<void> | undefined;
}

const api = createImplementer<Context>()(featureApi);

export const handlers = [
	api.handler("notes.create", async ({ context, input, reply }) => {
		context.runs.push("create");
		await context.gate;
		return reply(201, { revision: context.runs.length, text: input.body.text });
	}),
	api.handler("notes.list", ({ input, reply }) =>
		reply(200, {
			items: [],
			next_cursor: input.query.cursor ? null : "next one",
		}),
	),
	api.handler("notes.update", ({ context, fail, input, reply }) => {
		context.runs.push("update");
		return input.body.text === "gone"
			? fail("not_found")
			: reply(
					200,
					{ revision: 2, text: input.body.text },
					{
						headers: { etag: '"2"' },
					},
				);
	}),
	api.handler("notes.decide", ({ context, reply }) => {
		context.runs.push("decide");
		return reply(204);
	}),
	api.handler("notes.remove", ({ reply }) => reply(204)),
	api.handler("notes.render", ({ context, reply }) => {
		context.runs.push("render");
		return reply(
			202,
			{
				cost: null,
				created_at: "2026-03-16T09:30:00Z",
				error: null,
				finished_at: null,
				id: "op_1",
				kind: "video.render",
				object: "operation",
				progress: { percent: null },
				result: null,
				status: "queued",
			},
			{ headers: { location: "/operations/op_1" } },
		);
	}),
	api.handler("notes.watch", ({ fail, lastEventId: position, reply }) => {
		// Only positions from 5 on are still kept.
		if (position !== undefined && Number(position) < 5) {
			return fail("position_expired");
		}
		return reply(200, async function* events({ lastEventId }) {
			// Where the events that follow start from.
			yield { id: lastEventId ?? "6" };
			yield {
				data: { revision: 1, text: lastEventId ?? "start" },
				id: "7",
				type: "changed" as const,
			};
		});
	}),
] as const;

/** The caller named by the `x-actor` header, such as `agent:bot`. */
export const readActor = ({
	request,
}: {
	readonly request: Request;
}): Actor | undefined => {
	const [type, id] = (request.headers.get("x-actor") ?? "person:ada").split(
		":",
	);
	return (type === "agent" || type === "person" || type === "service") && id
		? { id, type }
		: undefined;
};

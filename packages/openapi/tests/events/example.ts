import { z } from "zod";
import {
	createMemoryInbox,
	createRemoteKeySet,
	createWebhookReceiver,
} from "../../src/events/index";
import {
	defineApi,
	defineEvent,
	defineExample,
	defineWebhook,
} from "../../src/index";

const noteData = z.object({ id: z.string(), title: z.string() });

export const noteSaved = defineEvent({
	data: noteData,
	description: "A note was saved.",
	examples: [
		defineExample(noteData, {
			name: "A note",
			value: { id: "a", title: "Hello" },
		}),
	],
	source: "urn:example:notes:{workspace}",
	touches: ["notes.list"],
	type: "com.example.note.saved",
	version: 1,
});

export const noteSavedHook = defineWebhook({
	description: "Sent to your address when a note is saved.",
	event: noteSaved,
});

export const eventApi = defineApi({
	description: "Keeps notes.",
	groups: [],
	title: "Notes",
	version: "1",
	webhooks: [noteSavedHook],
});

export const titles: string[] = [];

export const receive = createWebhookReceiver({
	events: [noteSaved],
	handlers: {
		"com.example.note.saved.v1": ({ event, transaction }) => {
			transaction.onCommit(() => titles.push(event.data.title));
		},
	},
	// For tests. In production, an inbox on your database.
	inbox: createMemoryInbox(),
	// Your own public address, as the sender calls it.
	url: "https://app.example/webhooks",
	keys: createRemoteKeySet({
		url: "https://notes.example/.well-known/jwks.json",
	}),
	allowedSources: ["urn:example:notes:home"],
	onError: (error) => {
		throw error;
	},
});

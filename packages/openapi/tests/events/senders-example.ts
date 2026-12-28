import {
	createMemoryInbox,
	createWebhookReceiver,
	type KeyResolver,
} from "../../src/events/index";
import { noteSaved } from "./example";

export const receiveFromBoth = (billing: KeyResolver, mail: KeyResolver) =>
	createWebhookReceiver({
		events: [noteSaved],
		handlers: { "com.example.note.saved.v1": () => undefined },
		inbox: createMemoryInbox(),
		onError: () => undefined,
		senders: {
			billing: {
				allowedSources: ["urn:example:billing"],
				keys: billing,
				types: ["com.example.note.saved.v1"],
			},
			mail: {
				allowedSources: ["urn:example:mail"],
				keys: mail,
				types: [],
			},
		},
		url: "https://app.example/webhooks",
	});

import {
	createEd25519Signer,
	createEvent,
	type DeliveryResult,
	deliverEvent,
} from "../../src/events/index";
import { noteSaved } from "./example";

export const sendNote = async (
	privateKey: string,
	call: (request: Request) => Promise<Response>,
): Promise<DeliveryResult> => {
	const event = await createEvent(noteSaved, {
		data: { id: "a", title: "Hello" },
		params: { workspace: "home" },
		subject: "a",
	});

	return await deliverEvent({
		// Refuse private, loopback and link-local addresses here.
		checkTarget: (url) => url.hostname === "hooks.example.com",
		event,
		fetch: call,
		signer: await createEd25519Signer("2026-12", privateKey),
		url: "https://hooks.example.com/notes",
	});
};

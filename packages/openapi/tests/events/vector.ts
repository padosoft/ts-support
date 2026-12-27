// Builds the webhook signed by TypeScript, the same bytes every time.

import { z } from "zod";
import {
	createEd25519Signer,
	createEvent,
	serializeEvent,
	signRequest,
} from "../../src/events/index";
import { defineEvent } from "../../src/index";

import phpVector from "./vectors/padosoft-webhook.json";

const released = defineEvent({
	data: z.object({
		highlights: z.array(z.string()),
		meta: z.object({}),
		title: z.string(),
		version: z.string(),
	}),
	description: "A release is live.",
	source: "urn:example:product:{product}",
	type: "com.example.release.published",
	version: 2,
});

export const buildVector = async () => {
	const created = 1_798_365_600;
	const targetUri =
		"https://hooks.example.com/webhooks/typescript?tenant=42&b=2&a=%C3%A9";
	const contentType = "application/cloudevents+json";
	const event = await createEvent(released, {
		causedBy: {
			specversion: "1.0",
			id: "0199f39f-11aa-7e0b-a1f2-90b5c1f0a001",
			source: "urn:example:editor",
			type: "com.example.release.drafted.v1",
			correlationid: "0199f3a2-8f1c-7cc1-b0a4-2f8f6d1f7a11",
			hopcount: 1,
		},
		data: {
			highlights: ["naïve café", "日本 🚀", 'quote " and \\ backslash'],
			meta: {},
			title: "Line one\nline two",
			version: "4.2.0",
		},
		dataschema: "https://docs.example/schemas/release-published.v2.json",
		id: "0199f3a2-8f1c-7cc1-b0a4-2f8f6d1f7a10",
		params: { product: "notes" },
		subject: "monthly-closing",
		time: new Date(created * 1000),
	});
	const body = serializeEvent(event);
	const headers = await signRequest({
		body: new TextEncoder().encode(body),
		contentType,
		created: new Date(created * 1000),
		method: "POST",
		signer: await createEd25519Signer(phpVector.key.kid, phpVector.key.d),
		targetUri,
	});

	return {
		source:
			"Signed by @padosoft/openapi (TypeScript) with the Ed25519 test key of RFC 9421 B.1.4",
		key: phpVector.key,
		created,
		method: "POST",
		targetUri,
		contentType,
		body,
		headers,
	};
};

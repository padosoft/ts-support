import { createRemoteKeySet } from "../../../src/events/index";
import php from "../vectors/padosoft-webhook.json";

import { runEventSuite } from "./suite";

let fetched = 0;
const createKeys = () =>
	createRemoteKeySet({
		fetch: async () => {
			fetched += 1;
			await new Promise((resolve) => setTimeout(resolve, 50));
			return Response.json({ keys: [php.key] });
		},
		url: "https://sender.example/jwks.json",
	});
// Shared between requests, as a receiver's would be.
const keys = createKeys();
const abandoned = createKeys();

export default {
	fetch: async (request: Request): Promise<Response> => {
		if (request.url.endsWith("/hang-up")) {
			// The request ends while the fetch it began is still running.
			abandoned.find(php.key.kid);
			return new Response();
		}
		if (request.url.endsWith("/after")) {
			const key = await abandoned.find(php.key.kid);
			return Response.json({ found: key?.keyId ?? null });
		}
		if (request.url.endsWith("/keys")) {
			const key = await keys.find(php.key.kid);
			return Response.json({ fetched, found: key?.keyId ?? null });
		}
		return Response.json(await runEventSuite());
	},
};

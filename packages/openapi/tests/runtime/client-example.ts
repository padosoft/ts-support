// The snippets of the README about the client. Type-checked, never run.
import { infiniteQueryOptions } from "@tanstack/react-query";

import {
	auth,
	createFetch,
	dedupe,
	type Fetch,
	retry,
	timeout,
} from "../../src/client/fetch/index";
import { createReactNativeRuntime } from "../../src/client/react-native";
import { NotesClient, notesPageQueries } from "../client/generated";

declare const session: {
	readonly token: string;
	readonly renew: () => Promise<void>;
};
declare const show: (text: string) => void;
declare const reload: () => Promise<void>;

export const smartFetch = createFetch({
	policies: [
		timeout({ ms: 30_000 }),
		auth({ getToken: () => session.token, refresh: () => session.renew() }),
		dedupe(),
		retry({ attempts: 3 }),
	],
});

export const api = new NotesClient({
	auth: auth({
		getToken: () => session.token,
		refresh: () => session.renew(),
	}),
	baseUrl: "https://notes.example",
	retry: retry(),
	timeout: timeout({ ms: 30_000 }),
});

export const follow = async (signal: AbortSignal) => {
	// Pages: `.pages()` gives each page, `.items()` each item.
	for await (const note of api.notes.list({}, { signal }).items()) {
		show(note.text);
	}

	// Long work: aborting stops the waiting, not the work.
	const { url } = await api.notes
		.render({ params: { note_id: "a" } })
		.wait({ onProgress: (operation) => show(operation.status), signal });
	show(url);

	// Streams: `reset` means that events were lost.
	for await (const event of api.notes.watch({ signal })) {
		if (event.type === "reset") {
			await reload();
		} else {
			show(event.data.text);
		}
	}
};

// Infinite queries, for `useInfiniteQuery`.
export const notePages = infiniteQueryOptions(notesPageQueries.list(api));

export const nativeClient = (fetch: Fetch, randomId: () => string) =>
	new NotesClient({
		baseUrl: "https://notes.example",
		runtime: createReactNativeRuntime({ fetch, randomId }),
		timeout: timeout({ ms: 30_000 }),
	});

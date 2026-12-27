import {
	createFetch,
	dedupe,
	defaultRuntime,
	readEventStream,
	retry,
	timeout,
} from "../../src/client/fetch/index";
import { type Case, drain, equal, nameOf, rejection, settle } from "./harness";

/** Runs the garbage collector, where the runtime lets a test do that. */
const collect = async (): Promise<void> => {
	const run: unknown = Reflect.get(globalThis, "gc");
	for (let turn = 0; typeof run === "function" && turn < 5; turn += 1) {
		run();
		// finalizers run between turns
		await settle();
	}
};

/** Checks of the end to end behaviour. */
export const endToEndCases: readonly Case[] = [
	[
		"Last-Event-ID arrives as the UTF-8 bytes of the id",
		async (baseUrl) => {
			const seen: string[] = [];
			for await (const item of readEventStream(`${baseUrl}/ids`)) {
				if (item.type === "event") {
					seen.push(item.data);
				}
				if (seen.length === 2) {
					break;
				}
			}
			const bytes = new TextEncoder().encode("évènement-€-𝄞");
			const hex = Array.from(bytes, (byte) =>
				byte.toString(16).padStart(2, "0"),
			).join("");
			equal(seen, ["first", hex]);
		},
	],
	[
		"a POST with a key makes one record although the answer was lost",
		async (baseUrl) => {
			const send = createFetch({
				policies: [timeout({ ms: 20_000 }), retry()],
				runtime: {
					...defaultRuntime,
					// The waits between tries are not waited for; the time limit is real.
					sleep: (ms, signal) =>
						ms === 20_000
							? defaultRuntime.sleep(ms, signal)
							: Promise.resolve(),
				},
			});
			const key = defaultRuntime.randomId();
			const response = await send(`${baseUrl}/notes`, {
				body: JSON.stringify({ text: "Hello" }),
				headers: { "content-type": "application/json", "idempotency-key": key },
				method: "POST",
			});
			equal(response.status, 201);
			equal(await response.json(), { attempts: 2, records: 1, text: "Hello" });
		},
	],
	[
		"a lone caller of a deduplicated GET can stop a real body",
		async (baseUrl) => {
			const send = createFetch({ policies: [dedupe()] });
			const caller = new AbortController();
			const response = await send(`${baseUrl}/endless`, {
				signal: caller.signal,
			});
			const text = rejection(drain(response));
			caller.abort();
			equal(nameOf(await text), "AbortError");
		},
	],
	[
		"shared callers of a real body keep its address and their own abort",
		async (baseUrl) => {
			const send = createFetch({ policies: [dedupe()] });
			const url = `${baseUrl}/endless`;
			const callers = [new AbortController(), new AbortController()];
			const [first, second] = await Promise.all(
				callers.map(({ signal }) => send(url, { signal })),
			);
			equal([first?.url, second?.url], [url, url]);
			const reader = second?.body?.getReader();
			const one = rejection(drain(first));
			callers[0]?.abort();
			equal(nameOf(await one), "AbortError");
			const chunk = await reader?.read();
			equal(new TextDecoder().decode(chunk?.value), "start");
			const two = rejection(reader?.read() ?? Promise.resolve());
			callers[1]?.abort();
			equal(nameOf(await two), "AbortError");
		},
	],
	[
		"the time limit leaves the body abortable after a garbage collection",
		async (baseUrl) => {
			const send = createFetch({
				policies: [timeout({ ms: 20_000 }), dedupe(), retry()],
			});
			// A plain `PUT` skips `dedupe`, so only the chain of signals stops it.
			for (const method of ["PUT", "GET"]) {
				const caller = new AbortController();
				const response = await send(`${baseUrl}/endless`, {
					method,
					signal: caller.signal,
				});
				const text = rejection(drain(response));
				// one method after the other
				await collect();
				caller.abort();
				// Only a failure waits for this timer: it turns a hang into a message.
				const late = new Promise((resolve) => {
					setTimeout(resolve, 3000, "still reading");
				});
				const found = await Promise.race([text.then(nameOf), late]);
				equal(found, "AbortError", `${method}:`);
			}
		},
	],
];

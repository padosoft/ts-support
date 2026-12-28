import { createFetch, dedupe } from "../../src/client/fetch/index";
import {
	type Case,
	equal,
	fake,
	gate,
	listenerCount,
	nameOf,
	ok,
	rejection,
	settle,
} from "./harness";

const URL_A = "http://api.test/a";

const held = () => {
	const answer = gate<Response>();
	// A new copy each time: one `Response` cannot answer two requests.
	const parts = fake(() => answer.promise.then((response) => response.clone()));
	const send = createFetch({ policies: [dedupe()], runtime: parts.runtime });
	return { ...parts, answer, send };
};

/** Checks of the dedupe behaviour. */
export const dedupeCases: readonly Case[] = [
	[
		"identical GETs share one request and each can read the body",
		async () => {
			const { answer, calls, send } = held();
			const work = [send(URL_A), send(URL_A), send(new Request(URL_A))];
			await settle();
			equal(calls.length, 1);
			answer.open(ok());
			const responses = await Promise.all(work);
			const bodies = await Promise.all(
				responses.map((response) => response.text()),
			);
			equal(bodies, Array(3).fill('{"ok":true}'));
			await send(URL_A);
			equal(calls.length, 2, "nothing is cached");
		},
	],
	[
		"what differs is not shared",
		async () => {
			const { calls, runtime } = fake(ok);
			const first = createFetch({
				policies: [dedupe({ vary: ["x-api-key"] })],
				runtime,
			});
			const second = createFetch({ policies: [dedupe()], runtime });
			const inits: RequestInit[] = [
				{},
				{ headers: { authorization: "a" } },
				{ headers: { authorization: "b" } },
				{ headers: { accept: "text/plain" } },
				{ headers: { "accept-language": "it" } },
				{ headers: { cookie: "s=1" } },
				{ headers: { "x-api-key": "k" } },
				// Never shared, even when equal.
				{ headers: { "if-none-match": "v1" } },
				{ headers: { "if-none-match": "v1" } },
				{ headers: { accept: "text/event-stream" } },
				{ headers: { accept: "text/event-stream" } },
				{ method: "POST" },
				{ method: "POST" },
			];
			await Promise.all([
				...inits.map((init) => first(URL_A, init)),
				first(`${URL_A}?q=1`),
				second(URL_A),
			]);
			// A browser drops `Cookie` from a request, so it cannot differ there.
			const hidden = new Request(URL_A, { headers: { cookie: "s=1" } });
			const dropped = hidden.headers.has("cookie") ? 0 : 1;
			equal(calls.length, inits.length + 2 - dropped);
		},
	],
	[
		"one caller giving up does not cancel the others",
		async () => {
			const { answer, calls, send } = held();
			const caller = new AbortController();
			const quitter = rejection(send(URL_A, { signal: caller.signal }));
			const stayer = send(URL_A);
			await settle();
			caller.abort();
			equal(nameOf(await quitter), "AbortError");
			equal(calls[0]?.signal.aborted, false);
			answer.open(ok());
			equal(await (await stayer).json(), { ok: true });
		},
	],
	[
		"when every caller gives up the request is cancelled",
		async () => {
			const { calls, send } = held();
			const callers = [new AbortController(), new AbortController()];
			const work = callers.map(({ signal }) =>
				rejection(send(URL_A, { signal })),
			);
			await settle();
			for (const caller of callers) {
				caller.abort();
			}
			equal((await Promise.all(work)).map(nameOf), [
				"AbortError",
				"AbortError",
			]);
			equal(calls[0]?.signal.aborted, true);
			rejection(send(URL_A));
			await settle();
			equal(calls.length, 2, "a new call starts over");
		},
	],
	[
		"a failure reaches every caller and no listener stays",
		async () => {
			const counter = listenerCount();
			const { runtime } = fake((_, attempt) => {
				if (attempt === 1) {
					throw new TypeError("connection lost");
				}
				return ok();
			});
			const send = createFetch({
				policies: [
					{
						name: "watch",
						wrap: (next) => (request) => {
							counter.watch(request.signal);
							return next(request);
						},
					},
					dedupe(),
				],
				runtime,
			});
			const errors = await Promise.all([
				rejection(send(URL_A)),
				rejection(send(URL_A)),
			]);
			equal(errors.map(nameOf), ["TypeError", "TypeError"]);
			const read = await Promise.all([send(URL_A), send(URL_A)]);
			await Promise.all(read.map((response) => response.text()));
			equal(counter.count(), 0);
		},
	],
	[
		"callers told apart by any header never share an answer",
		async () => {
			const { calls, runtime } = fake(ok);
			const send = createFetch({ policies: [dedupe()], runtime });
			const names = ["x-api-key", "x-workspace", "x-added-tomorrow"];
			await Promise.all(
				names.flatMap((name) =>
					["alice", "bob"].map((who) =>
						send(URL_A, { headers: { [name]: who } }),
					),
				),
			);
			equal(calls.length, 6);
		},
	],
	[
		"headers that never change an answer are left out, and more can be",
		async () => {
			const { calls, runtime } = fake(ok);
			const send = createFetch({
				policies: [dedupe({ ignore: ["X-Attempt"] })],
				runtime,
			});
			const strict = createFetch({
				policies: [dedupe({ vary: ["traceparent"] })],
				runtime,
			});
			const trace = (id: string) => ({
				headers: {
					traceparent: id,
					tracestate: id,
					"x-attempt": id,
					"x-correlation-id": id,
					"x-request-id": id,
				},
			});
			const plain = createFetch({ policies: [dedupe()], runtime });
			const usual = (id: string) => ({ headers: { traceparent: id } });
			await Promise.all([plain(URL_A, usual("1")), plain(URL_A, usual("2"))]);
			equal(calls.length, 1);
			await Promise.all([send(URL_A, trace("1")), send(URL_A, trace("2"))]);
			equal(calls.length, 2, "`ignore` adds to the list:");
			await Promise.all([strict(URL_A, usual("1")), strict(URL_A, usual("2"))]);
			equal(calls.length, 4, "`vary` puts one back:");
		},
	],
	[
		"a copy of a request shares only while nothing about it differs",
		async () => {
			const { calls, runtime } = fake(ok);
			const send = createFetch({ policies: [dedupe()], runtime });
			const original = new Request(URL_A, { headers: { "x-tenant": "a" } });
			const changed = original.clone();
			changed.headers.set("x-tenant", "b");
			await Promise.all([
				send(original.clone()),
				send(original.clone()),
				send(changed),
				send(original, { redirect: "manual" }),
			]);
			equal(calls.length, 3);
		},
	],
	[
		"what Cloudflare reads from `cf` tells requests apart, where it exists",
		async () => {
			const { calls, runtime } = fake(ok);
			const send = createFetch({ policies: [dedupe()], runtime });
			const init = (cacheKey: string): RequestInit =>
				Object.assign<RequestInit, object>({}, { cf: { cacheKey } });
			const kept = "cf" in new Request(URL_A, init("a"));
			await Promise.all([send(URL_A, init("a")), send(URL_A, init("b"))]);
			equal(calls.length, kept ? 2 : 1);
		},
	],
];

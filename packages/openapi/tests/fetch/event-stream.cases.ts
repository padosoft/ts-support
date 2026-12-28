import {
	createEventStreamParser,
	EventStreamError,
	type EventStreamOptions,
	readEventStream,
	type ServerSentEvent,
	type StreamItem,
} from "../../src/client/fetch/index";
import {
	type Case,
	equal,
	fake,
	json,
	nameOf,
	type Respond,
	rejection,
	settle,
} from "./harness";

const URL_A = "http://api.test/events";
const encoder = new TextEncoder();

const parse = (text: string, size = Number.POSITIVE_INFINITY) => {
	const bytes = encoder.encode(text);
	const parser = createEventStreamParser();
	const events: ServerSentEvent[] = [];
	const step = Math.min(size, bytes.length);
	for (let start = 0; start < bytes.length; start += step) {
		events.push(...parser.push(bytes.slice(start, start + step)));
		events.push(...parser.push(new Uint8Array()));
	}
	return { events, parser };
};

const datas = (text: string): string[] =>
	parse(text).events.map(({ data }) => data);

/** An event stream answer. It ends, breaks or stays open after its chunks. */
const sse = (
	chunks: readonly (string | Uint8Array)[],
	then: "end" | "break" | "open" = "end",
	onCancel: () => void = () => undefined,
): Response => {
	let index = 0;
	return new Response(
		new ReadableStream<Uint8Array>({
			cancel: onCancel,
			pull: (controller) => {
				const chunk = chunks[index];
				index += 1;
				if (chunk !== undefined) {
					controller.enqueue(
						typeof chunk === "string" ? encoder.encode(chunk) : chunk,
					);
				} else if (then === "break") {
					controller.error(new TypeError("cut"));
				} else if (then === "end") {
					controller.close();
				}
			},
		}),
		{ headers: { "content-type": "text/event-stream; charset=utf-8" } },
	);
};

const reader = (
	respond: Respond,
	options: Partial<EventStreamOptions> = {},
) => {
	const parts = fake(respond);
	const stream = readEventStream(URL_A, {
		isPositionTooOld: ({ status }) => status === 410,
		random: () => 0.5,
		runtime: parts.runtime,
		...options,
	});
	const take = async (count: number): Promise<string[]> => {
		const items: string[] = [];
		while (items.length < count) {
			// items arrive in order
			const { done, value } = await parts.clock.run(stream.next());
			if (done) {
				break;
			}
			items.push(label(value));
		}
		return items;
	};
	return { ...parts, stream, take };
};

const label = (item: StreamItem): string =>
	item.type === "reset" ? "reset" : item.data;

const event = (id: number | string): string => `id: ${id}\ndata: d${id}\n\n`;

/** A seeded generator, so a failure can be repeated. */
const seeded = (seed: number) => {
	let state = seed;
	return (limit: number): number => {
		state = (state * 48_271) % 2_147_483_647;
		return state % limit;
	};
};

/** Checks of the event stream behaviour. */
export const eventStreamCases: readonly Case[] = [
	[
		"the examples of the WHATWG text",
		async () => {
			equal(datas("data: YHOO\ndata: +2\ndata: 10\n\n"), ["YHOO\n+2\n10"]);
			const blocks = parse(
				": test stream\n\ndata: first event\nid: 1\n\ndata:second event\nid\n\ndata:  third event\n\n",
			).events;
			equal(
				blocks.map(({ data, lastEventId }) => [data, lastEventId]),
				[
					["first event", "1"],
					["second event", ""],
					[" third event", ""],
				],
			);
			equal(datas("data\n\ndata\ndata\n\ndata:"), ["", "\n"]);
			equal(datas("data:test\n\ndata: test\n\n"), ["test", "test"]);
		},
	],
	[
		"line endings, the byte order mark and every way of cutting",
		async () => {
			const text =
				"\uFEFFevent: note\r\ndata: è 🎉\rid: 7\nretry: 250\n\r\nretry: 1.5\nid: a\0b\nData: no\ndata:  x\r\r";
			const whole = parse(text);
			equal(whole.events, [
				{ data: "è 🎉", event: "note", lastEventId: "7", id: "7" },
				{ data: " x", event: "message", lastEventId: "7" },
			]);
			equal(whole.parser.retry(), 250);
			for (let size = 1; size < encoder.encode(text).length; size += 1) {
				equal(parse(text, size).events, whole.events, `chunks of ${size}:`);
			}
		},
	],
	[
		"an unfinished event leaves no trace",
		async () => {
			const { events, parser } = parse("id: 1\ndata: a\n\nid: 2\ndata: b\n");
			equal([events.length, parser.lastEventId()], [1, "1"]);
			equal(parse("id: 3\n\n").parser.lastEventId(), "3");
		},
	],
	[
		"it reconnects with Last-Event-ID and drops repeats",
		async () => {
			const { calls, take } = reader((_, attempt) =>
				attempt === 1
					? sse([event(1), event("é2")], "break")
					: sse([event("é2"), event(3)], "open"),
			);
			equal(await take(3), ["d1", "dé2", "d3"]);
			const sent = calls[1]?.headers.get("last-event-id") ?? "";
			const bytes = Uint8Array.from(sent, (char) => char.charCodeAt(0));
			// Workerd keeps header text. Elsewhere each character is one byte.
			equal(sent === "é2" ? sent : new TextDecoder().decode(bytes), "é2");
			equal(calls[0]?.headers.get("accept"), "text/event-stream");
		},
	],
	[
		"a stream cut at random points delivers every event once",
		async () => {
			for (let seed = 1; seed <= 20; seed += 1) {
				const random = seeded(seed);
				const { take } = reader((sent) => {
					const after = Number(sent.headers.get("last-event-id") ?? 0);
					// The server may repeat a few events before the position.
					const from = Math.max(1, after + 1 - random(3));
					let text = "";
					for (let id = from; id <= 40; id += 1) {
						text += event(id);
					}
					const bytes = encoder.encode(text);
					const cut = random(bytes.length + 120);
					const chunks: Uint8Array[] = [];
					for (let start = 0; start < Math.min(cut, bytes.length); ) {
						const end = Math.min(cut, start + 1 + random(30));
						chunks.push(bytes.slice(start, end));
						start = end;
					}
					return sse(chunks, random(2) ? "break" : "end");
				});
				// one seed after the other
				equal(
					await take(40),
					Array.from({ length: 40 }, (_, index) => `d${index + 1}`),
					`seed ${seed}:`,
				);
			}
		},
	],
	[
		"a position that is too old yields one reset",
		async () => {
			const { calls, take } = reader((_, attempt) => {
				if (attempt === 1) {
					return sse([event(1)]);
				}
				return attempt === 2 ? json(410, {}) : sse([event(1)], "open");
			});
			equal(await take(3), ["d1", "reset", "d1"]);
			equal(
				calls.map(({ headers }) => headers.get("last-event-id")),
				[null, "1", null],
			);
		},
	],
	[
		"45 seconds of silence breaks the connection, comments keep it",
		async () => {
			let push: (text: string) => void = () => undefined;
			let cancelled = 0;
			const { calls, clock, stream } = reader(() => {
				const body = new ReadableStream<Uint8Array>({
					cancel: () => {
						cancelled += 1;
					},
					start: (controller) => {
						push = (text) => controller.enqueue(encoder.encode(text));
					},
				});
				return new Response(body, {
					headers: { "content-type": "text/event-stream" },
				});
			});
			const caller = stream.next();
			await clock.advance(44_999);
			push(": ping\n\n");
			await clock.advance(44_999);
			equal([calls.length, cancelled], [1, 0]);
			await clock.advance(1);
			equal([calls.length, cancelled], [1, 1]);
			equal(calls[0]?.signal.aborted, true);
			await clock.advance(1000);
			equal(calls.length, 2);
			push(event(9));
			await settle();
			equal((await caller).done, false);
			await stream.return();
			equal(clock.pending(), 0);
		},
	],
	[
		"silence before the headers also counts",
		async () => {
			const { calls, clock, stream } = reader((_, attempt) =>
				attempt === 1
					? new Promise<Response>(() => undefined)
					: sse([event(1)], "open"),
			);
			const first = stream.next();
			await clock.advance(46_000);
			equal([calls.length, (await first).done], [2, false]);
			await stream.return();
		},
	],
	[
		"an abort throws, cancels the body and leaves no timer",
		async () => {
			let cancelled = false;
			const caller = new AbortController();
			const { clock, stream } = reader(
				() =>
					sse([event(1)], "open", () => {
						cancelled = true;
					}),
				{ signal: caller.signal },
			);
			await stream.next();
			const waiting = rejection(stream.next());
			await settle();
			caller.abort();
			equal(nameOf(await waiting), "AbortError");
			await settle();
			equal([cancelled, clock.pending()], [true, 0]);
		},
	],
	[
		"leaving the loop cancels the body",
		async () => {
			let cancelled = false;
			const { clock, stream } = reader(() =>
				sse([event(1), event(2)], "open", () => {
					cancelled = true;
				}),
			);
			for await (const item of stream) {
				equal(label(item), "d1");
				break;
			}
			await settle();
			equal([cancelled, clock.pending()], [true, 0]);
		},
	],
	[
		"status decides between waiting, ending and failing",
		async () => {
			const answers = [
				json(503, {}, { "retry-after": "7" }),
				sse(["retry: 2000\n\n", event(1)]),
				json(502, {}),
				json(502, {}),
				new Response(null, { status: 204 }),
			];
			const { calls, clock, take } = reader(
				(_, attempt) => answers[attempt - 1] ?? json(500, {}),
			);
			equal(await take(2), ["d1"]);
			equal(calls.length, 5);
			equal(
				clock.waits.filter((ms) => ms !== 45_000),
				[7000, 2000, 2000, 3000],
			);
			for (const answer of [json(401, { code: "no" }), json(200, {})]) {
				const refused = reader(() => answer);
				// one answer after the other
				const error = await rejection(refused.stream.next());
				equal(error instanceof EventStreamError, true);
				if (error instanceof EventStreamError) {
					await error.response.json();
				}
				equal(refused.clock.pending(), 0);
			}
		},
	],
	[
		"only the newest ids are remembered",
		async () => {
			const { take } = reader(
				(_, attempt) =>
					attempt === 1
						? sse([event(1), event(2), event(3)])
						: sse([event(3), event(2), event(1)], "open"),
				{ maxRememberedIds: 2 },
			);
			equal(await take(4), ["d1", "d2", "d3", "d1"]);
		},
	],
];

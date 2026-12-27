import {
	ApiError,
	ConnectionError,
	ContractClient,
} from "../../src/client/index";
import { infinitePages } from "../../src/client/infinite";
import {
	ApprovalRejectedError,
	ApprovalRequiredError,
	OperationCancelledError,
	OperationFailedError,
} from "../../src/client/operations";
import { callPages } from "../../src/client/pages";
import { createValidator } from "../../src/client/validation";
import { featureApi } from "../feature-fixture";
import {
	type Case,
	equal,
	fake,
	json,
	nameOf,
	type Respond,
	rejection,
	type Sent,
	START,
	settle,
} from "../fetch/harness";
import { NotesClient } from "./generated";
import { BASE, serve } from "./serve";

const client = (respond: Respond, validate = false) => {
	const parts = fake(respond);
	const api = new NotesClient({
		baseUrl: BASE,
		runtime: parts.runtime,
		...(validate ? { validator: createValidator(featureApi, "response") } : {}),
	});
	return { ...parts, api };
};

const note = (revision: number) => ({ revision, text: `n${revision}` });

/** Three pages: notes 1-2, 3-4 and 5. */
const pages = ({ url }: Sent): Response => {
	const from = Number(new URL(url).searchParams.get("cursor") ?? 1);
	return json(200, {
		items: [note(from), note(from + 1)].filter((one) => one.revision <= 5),
		next_cursor: from < 4 ? String(from + 2) : null,
	});
};

const collect = async <Value>(
	source: AsyncIterable<Value>,
): Promise<Value[]> => {
	const values: Value[] = [];
	for await (const value of source) {
		values.push(value);
	}
	return values;
};

const cursors = (calls: readonly Sent[]) =>
	calls.map(({ url }) => new URL(url).searchParams.get("cursor"));

const operation = (status: string, percent: number | null, more = {}) => ({
	cost: null,
	created_at: "2026-03-16T09:30:00Z",
	error: null,
	finished_at: null,
	id: "op_1",
	kind: "video.render",
	object: "operation",
	progress: { percent },
	result: null,
	status,
	...more,
});

const accepted = (location = "/operations/op_1") =>
	json(202, operation("queued", null), { location, "retry-after": "3" });

const render = (api: NotesClient, signal?: AbortSignal) =>
	api.notes.render({ params: { note_id: "n" } }, signal ? { signal } : {});

const done = operation("succeeded", 100, { result: { url: "v.mp4" } });

/** Checks of pages, operations, approvals and streams. */
export const featureCases: readonly Case[] = [
	[
		"pages and items follow the cursor, and the first request is used once",
		async () => {
			const { api, calls } = client(pages);
			const call = api.notes.list({ query: { tag: "t" } });
			const items = await collect(call.items());
			equal(
				items.map(({ revision }) => revision),
				[1, 2, 3, 4, 5],
			);
			equal(cursors(calls), [null, "3", "5"]);
			equal(
				calls.map(({ url }) => new URL(url).searchParams.get("tag")),
				["t", "t", "t"],
			);
			equal((await collect(call.pages())).length, 3);
			equal(calls.length, 6, "a second walk asks again:");
			equal((await api.notes.list()).next_cursor, "3");
		},
	],
	[
		"a walk stops on break, on abort and on a repeated cursor",
		async () => {
			const { api, calls } = client(pages);
			for await (const item of api.notes.list().items()) {
				equal(item.revision, 1);
				break;
			}
			equal(calls.length, 1);
			const caller = new AbortController();
			const walk = api.notes.list({}, { signal: caller.signal }).items();
			await walk.next();
			caller.abort();
			const stopped = await rejection(walk.next());
			equal(stopped instanceof ConnectionError && stopped.reason, "aborted");
			equal(calls.length, 2);
			const stuck = client((_, attempt) =>
				json(200, { items: [note(1)], next_cursor: attempt % 2 ? "a" : "b" }),
			);
			const error = await rejection(collect(stuck.api.notes.list().pages()));
			equal([error instanceof ConnectionError, stuck.calls.length], [true, 3]);
		},
	],
	[
		"offset pages stop at the total",
		async () => {
			const { calls, runtime } = fake(({ url }) => {
				const offset = Number(new URL(url).searchParams.get("offset") ?? 0);
				return json(200, {
					rows: [offset, offset + 1].slice(0, 5 - offset),
					total: 5,
				});
			});
			const raw = new ContractClient({ baseUrl: BASE, runtime });
			const call = callPages(
				raw,
				{
					body: "empty",
					id: "x.list",
					method: "GET",
					path: "/x",
					responses: { 200: "json" },
				},
				{ items: "rows", offset: "offset", style: "offset", total: "total" },
				{ query: { offset: 1 } },
			);
			equal(await collect(call.items()), [1, 2, 3, 4]);
			equal(calls.length, 2);
		},
	],
	[
		"infinite query options walk the same pages",
		async () => {
			const { api, calls } = client(pages);
			const options = infinitePages(
				{
					cursor: "cursor",
					items: "items",
					next: "next_cursor",
					style: "cursor",
				},
				{},
				(input, more) => api.notes.list(input, more),
			);
			equal(options.initialPageParam, null);
			const { signal } = new AbortController();
			const first = await options.queryFn({ pageParam: null, signal });
			const next = options.getNextPageParam(first, [first], null, [null]);
			equal(next, "3");
			await options.queryFn({ pageParam: "3", signal });
			equal(cursors(calls).slice(-1), ["3"]);
			equal(
				options.getNextPageParam(first, [first], null, [null, "3"]),
				undefined,
			);
		},
	],
	[
		"the server's own pages are walked",
		async () => {
			const { fetch, sent } = serve();
			const api = new NotesClient({ baseUrl: BASE, fetch });
			equal((await collect(api.notes.list().pages())).length, 2);
			equal(sent.length, 2);
		},
	],
	[
		"wait polls at the asked pace and reports only changes",
		async () => {
			const states = [
				operation("running", 10),
				operation("running", 10),
				operation("running", 60),
				done,
			];
			const { api, calls, clock } = client((_, attempt) =>
				attempt === 1 ? accepted() : json(200, states[attempt - 2]),
			);
			const seen: unknown[] = [];
			const result = await clock.run(
				render(api).wait({
					onProgress: ({ progress, status }) =>
						seen.push([status, progress.percent]),
				}),
			);
			equal(result, { url: "v.mp4" });
			equal(seen, [
				["queued", null],
				["running", 10],
				["running", 60],
				["succeeded", 100],
			]);
			equal(
				calls.map(({ method, url }) => `${method} ${new URL(url).pathname}`),
				["POST /notes/n/renders", ...Array(4).fill("GET /operations/op_1")],
			);
			equal(clock.now() - START, 4 * 3000);
		},
	],
	[
		"failed and cancelled operations are typed errors",
		async () => {
			const failure = {
				code: "render_broke",
				detail: "No codec.",
				status: 500,
			};
			for (const validate of [false, true]) {
				const failed = client(
					(_, attempt) =>
						attempt === 1
							? accepted()
							: json(200, operation("failed", null, { error: failure })),
					validate,
				);
				// one setting after the other
				const error = await failed.clock.run(
					rejection(render(failed.api).wait()),
				);
				equal(
					error instanceof OperationFailedError && error instanceof ApiError,
					true,
				);
				equal(
					error instanceof ApiError && [error.problem.code, error.message],
					["render_broke", "No codec."],
				);
			}
			const cancelled = client((_, attempt) =>
				attempt === 1 ? accepted() : json(200, operation("cancelled", null)),
			);
			const error = await cancelled.clock.run(
				rejection(render(cancelled.api).wait()),
			);
			equal(error instanceof OperationCancelledError, true);
		},
	],
	[
		"an abort stops the waiting and cancels nothing",
		async () => {
			const { api, calls, clock } = client((_, attempt) =>
				attempt === 1 ? accepted() : json(200, operation("running", 1)),
			);
			const caller = new AbortController();
			const work = rejection(render(api).wait({ signal: caller.signal }));
			await clock.advance(3000);
			caller.abort();
			const error = await work;
			equal(error instanceof ConnectionError && error.reason, "aborted");
			equal(
				[calls.map(({ method }) => method), clock.pending()],
				[["POST", "GET"], 0],
			);
		},
	],
	[
		"passing failures are waited out, and another origin is refused",
		async () => {
			const { api, clock } = client((_, attempt) => {
				if (attempt === 1) {
					return accepted();
				}
				return attempt === 2
					? json(
							429,
							{ code: "rate_limited", status: 429 },
							{ "retry-after": "20" },
						)
					: json(200, done);
			});
			equal(await clock.run(render(api).wait()), { url: "v.mp4" });
			equal(clock.now() - START, 3000 + 20_000);
			const gone = client((_, attempt) =>
				attempt === 1
					? accepted()
					: json(404, { code: "not_found", status: 404 }),
			);
			const missing = await gone.clock.run(rejection(render(gone.api).wait()));
			equal([missing instanceof ApiError, gone.calls.length], [true, 2]);
			const away = client(() => accepted("http://elsewhere.test/operations/1"));
			const refused = await away.clock.run(rejection(render(away.api).wait()));
			equal([refused instanceof ConnectionError, away.calls.length], [true, 1]);
		},
	],
	[
		"a proposal is an error for wait, and waitForApproval follows it",
		async () => {
			for (const decision of ["approved", "rejected"]) {
				const server = serve();
				let reads = 0;
				const { api, clock } = client(async (sent) => {
					const path = new URL(sent.url).pathname;
					if (path === "/proposals/1") {
						const answers = reads++ < 2 ? "pending" : decision;
						return json(200, {
							operation_url: "/operations/op_1",
							status: answers,
						});
					}
					if (path === "/operations/op_1") {
						return json(200, done);
					}
					return await server.fetch(
						new Request(sent.url, {
							headers: sent.headers,
							method: sent.method,
						}),
					);
				});
				const agent = () =>
					api.notes.render(
						{ params: { note_id: "n" } },
						{ headers: { "x-actor": "agent:bot" } },
					);
				// one decision after the other
				const required = await clock.run(rejection(agent().wait()));
				if (!(required instanceof ApprovalRequiredError)) {
					throw required;
				}
				equal(required.location, "/proposals/1");
				const work = agent().waitForApproval();
				if (decision === "approved") {
					equal(await clock.run(work), { url: "v.mp4" });
				} else {
					equal(
						(await clock.run(rejection(work))) instanceof ApprovalRejectedError,
						true,
					);
				}
			}
		},
	],
	[
		"a stream yields typed events of the real server",
		async () => {
			const { fetch, sent } = serve();
			const api = new NotesClient({
				baseUrl: BASE,
				fetch,
				validator: createValidator(featureApi, "response"),
			});
			const events = api.notes.watch();
			equal(sent.length, 0, "nothing is sent before iterating:");
			for await (const event of events) {
				equal(event, {
					data: { revision: 1, text: "start" },
					id: "7",
					type: "changed",
				});
				break;
			}
			equal(sent.length, 1);
		},
	],
	[
		"a stream resets, skips unknown events and ends with typed errors",
		async () => {
			const sse = (text: string) =>
				new Response(text, {
					headers: { "content-type": "text/event-stream" },
				});
			const changed = (id: number) =>
				`id: ${id}\nevent: changed\ndata: {"revision":${id},"text":"t"}\n\n`;
			const { api, clock } = client((_, attempt) => {
				const answers = [
					() => sse(`id: 1\nevent: added_tomorrow\ndata: {}\n\n${changed(2)}`),
					() => json(410, { code: "position_expired", status: 410 }),
					() => sse(changed(3)),
					() => json(403, { code: "forbidden", status: 403 }),
				];
				return answers[attempt - 1]?.() ?? json(500, {});
			});
			const stream = api.notes.watch()[Symbol.asyncIterator]();
			const next = async () => {
				const { value } = await clock.run(stream.next());
				return value?.type === "changed" ? value.data.revision : value?.type;
			};
			equal([await next(), await next(), await next()], [2, "reset", 3]);
			const error = await clock.run(rejection(stream.next()));
			equal(error instanceof ApiError && error.problem.code, "forbidden");

			const invalid = client(
				() => sse('id: 1\nevent: changed\ndata: {"revision":"x"}\n\n'),
				true,
			);
			const bad = await rejection(collect(invalid.api.notes.watch()));
			equal(nameOf(bad), "ConnectionError");

			const trusting = client(() =>
				sse('id: 1\nevent: changed\ndata: {"revision":"x"}\n\n'),
			);
			for await (const event of trusting.api.notes.watch()) {
				equal(event.type, "changed", "no check when validation is off:");
				break;
			}

			const quiet = client(() => new Promise<Response>(() => undefined));
			const caller = new AbortController();
			const work = rejection(
				collect(quiet.api.notes.watch({ signal: caller.signal })),
			);
			await settle();
			caller.abort();
			const stopped = await work;
			equal(stopped instanceof ConnectionError && stopped.reason, "aborted");
		},
	],
	[
		"reading an operation again drops the headers of the write, in any case",
		async () => {
			const { api, calls, clock } = client((_, attempt) =>
				attempt === 1 ? accepted() : json(200, done),
			);
			const options = {
				headers: { "Idempotency-Key": '"k"', "If-Match": '"1"', "X-Keep": "y" },
			};
			await clock.run(
				api.notes.render({ params: { note_id: "n" } }, options).wait(),
			);
			equal(
				["idempotency-key", "if-match", "x-keep"].map((name) =>
					calls[1]?.headers.get(name),
				),
				[null, null, "y"],
			);
		},
	],
	[
		"a stream takes the headers of the call over the defaults",
		async () => {
			const { calls, runtime } = fake(
				() => new Response(null, { status: 204 }),
			);
			const api = new NotesClient({
				baseUrl: BASE,
				headers: { Authorization: "Bearer default" },
				runtime,
			});
			await collect(
				api.notes.watch({ headers: { authorization: "Bearer call" } }),
			);
			equal(calls[0]?.headers.get("authorization"), "Bearer call");
		},
	],
];

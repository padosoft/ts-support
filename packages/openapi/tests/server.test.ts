import { expect, test } from "bun:test";

import {
	type ActionPolicy,
	createCursorCodec,
	createEventStream,
	createMemoryIdempotencyStore,
	filtersOf,
	implement,
	matchesIfMatch,
	type RateLimiter,
	readIdempotencyKey,
	type SubjectResolver,
} from "../src/server/index";
import {
	type Context,
	cursorPages,
	featureApi,
	handlers,
	readActor,
} from "./feature-fixture";

const setup = (
	options: {
		readonly policy?: ActionPolicy<Context>;
		readonly rateLimiter?: RateLimiter<Context>;
		readonly subjectResolver?: SubjectResolver<Context>;
	} = {},
) => {
	const context: Context = { runs: [] };
	const errors: unknown[] = [];
	const steps: string[] = [];
	const server = implement(featureApi, handlers, {
		createContext: () => context,
		idempotencyStore: createMemoryIdempotencyStore(),
		onError: (error) => errors.push(error),
		policy: options.policy ?? {
			decide: ({ actor, description }) =>
				actor?.type === "agent"
					? {
							decision: "ask",
							location: "/proposals/1",
							proposal: { object: "proposal", summary: description ?? "" },
						}
					: { decision: "allow" },
		},
		resolveActor: readActor,
		...(options.rateLimiter ? { rateLimiter: options.rateLimiter } : undefined),
		subjectResolver: options.subjectResolver ?? {
			resolve: ({ endpoint }) => {
				steps.push("subject");
				return endpoint.concurrency ? { etag: "1" } : undefined;
			},
		},
	});
	const send = async (
		method: string,
		path: string,
		{
			body,
			headers = {},
		}: {
			readonly body?: unknown;
			readonly headers?: Record<string, string>;
		} = {},
	) =>
		await server.fetch(
			new Request(`http://notes.test${path}`, {
				headers: {
					...(body === undefined
						? undefined
						: { "content-type": "application/json" }),
					...headers,
				},
				method,
				...(body === undefined ? undefined : { body: JSON.stringify(body) }),
			}),
		);
	const create = async (key: string, text = "hi", actor = "person:ada") =>
		await send("POST", "/notes", {
			body: { text },
			headers: { "idempotency-key": `"${key}"`, "x-actor": actor },
		});
	return { context, create, errors, send, steps };
};

const codeOf = async (response: Response): Promise<string> => {
	// SAFETY: every answer read here is a problem.
	const { code } = (await response.json()) as { code: string };
	return `${response.status} ${code}`;
};

test("problems follow the conventions and name each failure", async () => {
	const { send } = setup();
	const response = await send("POST", "/notes", {
		body: { extra: 1, text: "" },
		headers: { "idempotency-key": "k" },
	});
	// SAFETY: the answer is a problem.
	const problem = (await response.json()) as Record<string, unknown>;
	expect(response.status).toBe(422);
	expect(response.headers.get("content-type")).toBe("application/problem+json");
	expect(problem["code"]).toBe("validation_failed");
	expect(problem["type"]).toBe("https://docs.example/errors/validation_failed");
	expect(problem["instance"]).toStartWith("urn:uuid:");
	expect(problem["issues"]).toMatchObject([
		{ code: "unknown_field", path: "body.extra", pointer: "/body/extra" },
		{ code: "too_small", path: "body.text", pointer: "/body/text" },
	]);
	expect(await codeOf(await send("GET", "/notes?tags=a"))).toBe(
		"422 validation_failed",
	);
	expect(await codeOf(await send("GET", "/nothing"))).toBe(
		"404 route_not_found",
	);
});

test("an idempotency key is needed, and runs its action once", async () => {
	const { context, create, send } = setup();
	expect(
		await codeOf(await send("POST", "/notes", { body: { text: "a" } })),
	).toBe("400 idempotency_key_missing");
	const first = await create("k1");
	const second = await create("k1");
	expect([first.status, second.status]).toEqual([201, 201]);
	expect(await second.json()).toEqual(await first.json());
	expect(context.runs).toEqual(["create"]);
	expect(await codeOf(await create("k1", "other"))).toBe(
		"422 idempotency_key_reused",
	);
	// Keys of one caller say nothing about those of another.
	expect((await create("k1", "other", "person:bob")).status).toBe(201);
});

test("two requests at once with one key: one runs, one is told to wait", async () => {
	const { context, create } = setup();
	let open = () => {};
	context.gate = new Promise((resolve) => {
		open = resolve;
	});
	const both = Promise.all([create("k"), create("k")]);
	await Bun.sleep(10);
	open();
	const answers = await both;
	const statuses = answers.map(({ status }) => status).toSorted();
	expect(statuses).toEqual([201, 409]);
	const refused = answers.find(({ status }) => status === 409);
	expect(refused?.headers.get("retry-after")).toBe("1");
	expect(context.runs).toEqual(["create"]);
});

test("an unexpected failure frees the key", async () => {
	const { context, create, errors } = setup();
	context.gate = Promise.reject(new Error("database down"));
	context.gate.catch(() => null);
	expect((await create("k")).status).toBe(500);
	context.gate = undefined;
	expect((await create("k")).status).toBe(201);
	expect(errors).toHaveLength(1);
});

test("a retried agent request gets the same proposal", async () => {
	let asked = 0;
	const { context, create } = setup({
		policy: {
			decide: ({ description }) => {
				asked += 1;
				return {
					decision: "ask",
					location: "/proposals/1",
					proposal: {
						object: "proposal",
						operation_url: null,
						status: "pending",
						summary: `${asked} ${description}`,
					},
				};
			},
		},
	});
	const first = await create("k", "tea", "agent:bot");
	const second = await create("k", "tea", "agent:bot");
	expect(first.status).toBe(202);
	expect(await first.json()).toEqual({
		object: "proposal",
		operation_url: null,
		status: "pending",
		summary: "1 Add the note tea",
	});
	expect(await second.json()).toMatchObject({ summary: "1 Add the note tea" });
	expect([asked, context.runs]).toEqual([1, []]);
});

test("a held action must say where the decision can be read", async () => {
	const { errors, send } = setup({
		policy: {
			// @ts-expect-error without `location` the caller cannot follow it
			decide: () => ({
				decision: "ask",
				proposal: {
					object: "proposal",
					operation_url: null,
					status: "pending",
					summary: "x",
				},
			}),
		},
	});
	const response = await send("POST", "/notes", {
		body: { text: "hi" },
		headers: { "idempotency-key": '"k"', "x-actor": "agent:bot" },
	});
	expect(response.status).toBe(500);
	expect(String(errors[0])).toContain("location");
});

test("validation comes before the subject, and the policy can refuse", async () => {
	const { context, send, steps } = setup({
		policy: { decide: () => ({ decision: "deny", detail: "Not today." }) },
	});
	await send("PATCH", "/notes/1", { body: {}, headers: { "if-match": '"1"' } });
	expect(steps).toEqual([]);
	const denied = await send("PATCH", "/notes/1", {
		body: { text: "x" },
		headers: { "if-match": '"1"' },
	});
	expect(await denied.json()).toMatchObject({
		code: "forbidden",
		detail: "Not today.",
	});
	expect([steps, context.runs]).toEqual([["subject"], []]);
});

test("If-Match is required and a stale one is refused", async () => {
	const { context, send } = setup();
	const patch = async (ifMatch?: string, text = "new") =>
		await send("PATCH", "/notes/1", {
			body: { text },
			headers: ifMatch ? { "if-match": ifMatch } : {},
		});
	expect(await codeOf(await patch())).toBe("428 precondition_required");
	expect(await codeOf(await patch('"0"'))).toBe("412 precondition_failed");
	expect(await codeOf(await patch('W/"1"'))).toBe("412 precondition_failed");
	expect(context.runs).toEqual([]);
	const done = await patch('"0", "1"');
	expect(done.status).toBe(200);
	expect(done.headers.get("etag")).toBe('"2"');
	expect(done.headers.get("deprecation")).toBe("@1767225600");
	expect(done.headers.get("sunset")).toBe("Fri, 01 Jan 2027 00:00:00 GMT");
	const gone = await patch("*", "gone");
	expect(gone.headers.get("deprecation")).not.toBeNull();
	expect(await codeOf(gone)).toBe("404 not_found");
});

test("PATCH accepts a merge patch", async () => {
	const { send } = setup();
	const response = await send("PATCH", "/notes/1", {
		body: { text: "x" },
		headers: {
			"content-type": "application/merge-patch+json",
			"if-match": '"1"',
		},
	});
	expect(response.status).toBe(200);
});

test("actors and hidden endpoints refuse agents", async () => {
	const { context, send } = setup();
	const as = async (actor: string, method: string, path: string) =>
		await send(method, path, { headers: { "x-actor": actor } });
	expect(await codeOf(await as("agent:bot", "DELETE", "/notes/1"))).toBe(
		"403 forbidden",
	);
	expect((await as("service:job", "DELETE", "/notes/1")).status).toBe(204);
	expect(
		await codeOf(await as("service:job", "POST", "/notes/1/approve")),
	).toBe("403 forbidden");
	expect(await codeOf(await as("nobody", "POST", "/notes/1/approve"))).toBe(
		"401 unauthorized",
	);
	expect(context.runs).toEqual([]);
});

test("long work answers 202 with where to look", async () => {
	const { send } = setup();
	const response = await send("POST", "/notes/1/renders");
	expect(response.status).toBe(202);
	expect(response.headers.get("location")).toBe("/operations/op_1");
	expect(response.headers.get("retry-after")).toBe("5");
	expect(await response.json()).toMatchObject({
		object: "operation",
		status: "queued",
	});
});

test("a stream resumes from Last-Event-ID", async () => {
	const { send } = setup();
	const response = await send("GET", "/notes/changes", {
		headers: { "last-event-id": "6" },
	});
	expect(response.headers.get("content-type")).toBe("text/event-stream");
	expect(await response.text()).toBe(
		'id: 7\nevent: changed\ndata: {"revision":1,"text":"6"}\n\n',
	);
});

test("a position that is no longer kept answers 410, not a stream", async () => {
	const { errors, send } = setup();
	const response = await send("GET", "/notes/changes", {
		headers: { "last-event-id": "2" },
	});
	expect(response.headers.get("content-type")).toBe("application/problem+json");
	expect(await codeOf(response)).toBe("410 position_expired");
	expect(errors).toEqual([]);
});

test("a new stream is told its position before the first event", async () => {
	const { send } = setup();
	const response = await send("GET", "/notes/changes");
	expect(await response.text()).toBe(
		'id: 6\n\nid: 7\nevent: changed\ndata: {"revision":1,"text":"start"}\n\n',
	);
});

test("a position is not sent over the one the caller resumes from", async () => {
	const response = createEventStream(
		(async function* events() {
			yield { id: "9" };
			yield { data: 1, id: "7" };
			yield { id: "8" };
		})(),
		{
			request: new Request("http://notes.test", {
				headers: { "last-event-id": "6" },
			}),
		},
	);
	// A later position moves the caller on, so it is sent.
	expect(await response.text()).toBe("id: 7\ndata: 1\n\nid: 8\n\n");
});

test("a caller that already left starts no source and no timer", async () => {
	let started = false;
	const response = createEventStream(
		async function* events({ signal }) {
			started = true;
			await new Promise((resolve) => signal.addEventListener("abort", resolve));
		},
		{
			heartbeatMs: 5,
			request: new Request("http://notes.test", {
				signal: AbortSignal.abort(),
			}),
		},
	);
	const chunk = await response.body?.getReader().read();
	expect(chunk?.done).toBe(true);
	expect(started).toBe(false);
});

test("an event without an id ends the stream with an error", async () => {
	const failures: unknown[] = [];
	const response = createEventStream(
		(async function* events() {
			yield { data: 1, id: "" };
		})(),
		{
			onError: (error) => failures.push(error),
			request: new Request("http://notes.test"),
		},
	);
	expect(response.text()).rejects.toThrow("id");
	await Bun.sleep(5);
	expect(failures).toHaveLength(1);
});

test("a quiet stream sends comments, and stops when the caller leaves", async () => {
	let left = false;
	const response = createEventStream(
		async function* events({ signal }) {
			signal.addEventListener("abort", () => {
				left = true;
			});
			await new Promise((resolve) => signal.addEventListener("abort", resolve));
		},
		{ heartbeatMs: 5, request: new Request("http://notes.test") },
	);
	const reader = response.body?.getReader();
	const chunk = await reader?.read();
	expect(new TextDecoder().decode(chunk?.value)).toBe(":\n\n");
	await reader?.cancel();
	expect(left).toBe(true);
});

test("cursor lists link to the next page", async () => {
	const { send } = setup();
	const first = await send("GET", "/notes?tag=a");
	expect(first.headers.get("link")).toBe(
		'<?tag=a&cursor=next+one>; rel="next"',
	);
	expect((await send("GET", "/notes?cursor=x")).headers.get("link")).toBeNull();
});

test("rate limits are told and enforced", async () => {
	let left = 1;
	const { send } = setup({
		rateLimiter: {
			check: () => {
				left -= 1;
				return {
					allowed: left >= 0,
					policy: "default",
					quota: 1,
					remaining: left,
					resetSeconds: 30,
					windowSeconds: 60,
				};
			},
		},
	});
	const first = await send("GET", "/notes");
	expect(first.headers.get("ratelimit-policy")).toBe('"default";q=1;w=60');
	expect(first.headers.get("ratelimit")).toBe('"default";a=0;w=30');
	const second = await send("GET", "/notes");
	expect(second.headers.get("retry-after")).toBe("30");
	expect(await codeOf(second)).toBe("429 rate_limited");
});

test("a server that lacks a port fails before any request", () => {
	expect(() =>
		implement(featureApi, handlers, {
			createContext: () => ({ runs: [] }),
			onError: () => {},
			resolveActor: readActor,
		}),
	).toThrow('option "idempotencyStore"');
});

test("a cursor of one list or tenant is refused by another", async () => {
	const codec = createCursorCodec({ secret: "a secret of sixteen or more" });
	const scope = { endpoint: "notes.list", tenant: "north" };
	const cursor = await codec.encode([1], {}, scope);
	expect(await codec.decode(cursor, {}, scope)).toEqual([1]);
	for (const other of [
		{ endpoint: "drafts.list", tenant: "north" },
		{ endpoint: "notes.list", tenant: "south" },
		{ endpoint: "notes.list" },
	]) {
		await expect(codec.decode(cursor, {}, other)).rejects.toMatchObject({
			extra: { issues: [{ code: "invalid_cursor" }] },
		});
	}
});

test("cursors are signed and bound to their filters", async () => {
	const codec = createCursorCodec({ secret: "a secret of sixteen or more" });
	const scope = { endpoint: "notes.list" };
	const filters = filtersOf({ cursor: "x", limit: 2, tag: "a" }, cursorPages);
	expect(filters).toEqual({ tag: "a" });
	const cursor = await codec.encode(["2026-03-16", 7], filters, scope);
	expect(await codec.decode(cursor, filters, scope)).toEqual(["2026-03-16", 7]);
	const [payload = "", signature = ""] = cursor.split(".");
	const tampered = `${payload.slice(0, -2)}AA.${signature}`;
	const other = createCursorCodec({ secret: "another secret, long too" });
	for (const [value, used, code] of [
		[tampered, filters, "invalid_cursor"],
		["nonsense", filters, "invalid_cursor"],
		[await other.encode([1], filters, scope), filters, "invalid_cursor"],
		[cursor, { tag: "b" }, "cursor_filters_changed"],
	] as const) {
		expect(codec.decode(value, used, scope)).rejects.toMatchObject({
			definition: { code: "validationFailed" },
			extra: { issues: [{ code, pointer: "/query/cursor" }] },
		});
	}
	expect(() => createCursorCodec({ secret: "short" })).toThrow();
});

test("headers of the drafts and of RFC 9110 are read strictly", () => {
	expect(readIdempotencyKey('"a \\"b\\""')).toBe('a "b"');
	expect(readIdempotencyKey("8e03978e")).toBe("8e03978e");
	expect(readIdempotencyKey('"open')).toBeUndefined();
	expect(readIdempotencyKey(`"${"a".repeat(256)}"`)).toBeUndefined();
	expect(matchesIfMatch('"1"', "1")).toBe(true);
	expect(matchesIfMatch('"1"', 'W/"1"')).toBe(false);
	expect(matchesIfMatch("*", undefined)).toBe(false);
});

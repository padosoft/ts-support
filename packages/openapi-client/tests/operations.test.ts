import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { defaultRuntime } from "@padosoft/openapi/client/fetch";
import { ApiError, OpenApiClient } from "../src";
import { auth } from "../src/fetch";
import {
	ApprovalRequiredError,
	OperationCancelledError,
	OperationFailedError,
	type WaitOptions,
	waitFor,
} from "../src/operations";
import { BASE_URL, fakeFetch, json, rejectionOf } from "./helpers";

interface Render {
	url: string;
}

interface Operation {
	object: "operation";
	id: string;
	status: "running" | "succeeded" | "failed" | "cancelled";
	progress?: { done: number };
	result?: Render;
}

export type RenderPaths = {
	"/videos/render": {
		post: {
			responses: {
				202: { content: { "application/json": { schema: Operation } } };
			};
		};
	};
};

class RenderClient extends OpenApiClient<RenderPaths> {
	render(options?: WaitOptions<Render, { done: number }>) {
		return waitFor(this, this.client.POST("/videos/render"), options);
	}
}

const operation = (more: object = {}) => ({
	object: "operation",
	id: "op1",
	status: "running",
	...more,
});

const accepted = (location: string | null, body: unknown = operation()) =>
	new Response(JSON.stringify(body), {
		status: 202,
		headers: {
			"Content-Type": "application/json",
			...(location === null ? {} : { Location: location }),
		},
	});

/** Answers the POST with 202, and each GET with the next of `reads`. */
const server = (
	reads: (Response | Error)[],
	{ location = "/operations/op1", first = accepted(location) } = {},
) => {
	const fake = fakeFetch((request) => {
		if (request.method === "POST") return first;
		const next = reads.shift() ?? json(500, { message: "no more" });
		if (next instanceof Error) throw next;
		return next;
	});
	const api = new RenderClient({
		baseUrl: `${BASE_URL}/v1`,
		fetch: fake.fetch,
		auth: auth({ getToken: () => "t", refresh: () => Promise.resolve() }),
	});
	return { api, fake };
};

const done = json.bind(
	null,
	200,
	operation({ status: "succeeded", result: { url: "u" } }),
);

let waits: number[] = [];
let sleep: ReturnType<typeof spyOn<typeof defaultRuntime, "sleep">>;

beforeEach(() => {
	waits = [];
	sleep = spyOn(defaultRuntime, "sleep").mockImplementation((ms) => {
		waits.push(ms);
		return Promise.resolve();
	});
});

afterEach(() => {
	sleep.mockRestore();
});

describe("waitFor", () => {
	it("follows Location to the result, with progress and the credentials", async () => {
		const { api, fake } = server([
			json(200, operation()),
			json(200, operation({ progress: { done: 1 } })),
			done(),
		]);
		const seen: string[] = [];

		const result = await api.render({
			onProgress: ({ status, progress }) => {
				seen.push(`${status} ${progress?.done ?? "-"}`);
			},
		});

		expect(result).toEqual({ url: "u" });
		expect(seen).toEqual(["running -", "running 1", "succeeded -"]);
		expect(waits).toEqual([2000, 2000, 2000]);
		expect(fake.requests.slice(1).map((request) => request.url)).toEqual(
			[1, 2, 3].map(() => `${BASE_URL}/operations/op1`),
		);
		expect(fake.requests[1]?.headers.get("authorization")).toBe("Bearer t");
	});

	it("waits what Retry-After asks, at least a second", async () => {
		const first = accepted("/operations/op1");
		first.headers.set("Retry-After", "7");
		const soon = json(200, operation());
		soon.headers.set("Retry-After", "0");
		const { api } = server([soon, done()], { first });

		await api.render();

		expect(waits).toEqual([7000, 1000]);
	});

	it.each([
		["a relative address", "operations/op1", `${BASE_URL}/v1/operations/op1`],
		[
			"an address with a query and a final slash",
			`${BASE_URL}/o/op1/?v=1`,
			`${BASE_URL}/o/op1/?v=1`,
		],
	])("reads %s", async (_name, location, url) => {
		const { api, fake } = server([done()], { location });

		await api.render();

		expect(fake.requests[1]?.url).toBe(url);
	});

	it.each([
		"https://evil.example.test/operations/op1",
		"//evil.example.test/x",
		"http://api.example.test/operations/op1",
		"data:text/plain,x",
	])("refuses another origin: %s", async (location) => {
		const { api, fake } = server([done()], { location });

		const error = await rejectionOf(api.render());

		expect(error.message).toContain("Refused to follow");
		expect(fake.requests).toHaveLength(1);
	});

	it.each([
		["follows the origin of the answer", false, "succeeds"],
		["refuses after a redirect", true, "has no address"],
	])("built from an instance %s", async (_name, redirected, end) => {
		const first = accepted("/operations/op1");
		Object.defineProperties(first, {
			url: { value: `${BASE_URL}/v1/videos/render` },
			redirected: { value: redirected },
		});
		const { api } = server([done()], { first });
		const shared = new RenderClient(api.instance as never);

		const outcome = await shared.render().then(
			() => "succeeds",
			(error: Error) => error.message,
		);

		expect(outcome).toContain(end);
	});

	it("needs a Location", async () => {
		const { api } = server([], { first: accepted(null) });

		expect((await rejectionOf(api.render())).message).toBe(
			"Expected a Location header.",
		);
	});

	it("needs an operation", async () => {
		const { api } = server([json(200, { nope: true })]);

		expect((await rejectionOf(api.render())).message).toBe(
			"Expected an operation.",
		);
	});

	it("throws what the first answer says", async () => {
		const { api } = server([], { first: json(422, { message: "bad" }) });

		expect((await rejectionOf(api.render())).message).toBe(
			'API Error 422: {"message":"bad"}',
		);
	});

	it("throws when the work failed or was cancelled", async () => {
		const problem = { code: "boom", status: 503, title: "Boom" };
		const failed = server([
			json(200, operation({ status: "failed", error: problem })),
		]);
		const error = await rejectionOf(failed.api.render());

		expect(error).toBeInstanceOf(OperationFailedError);
		expect(error).toBeInstanceOf(ApiError);
		expect((error as OperationFailedError).is("boom")).toBe(true);
		expect((error as OperationFailedError).status).toBe(503);
		expect((error as OperationFailedError).operation.id).toBe("op1");

		const silent = server([json(200, operation({ status: "failed" }))]);
		expect(await rejectionOf(silent.api.render())).toMatchObject({
			status: 500,
			code: "unknown",
		});

		const cancelled = server([json(200, operation({ status: "cancelled" }))]);
		expect(await rejectionOf(cancelled.api.render())).toBeInstanceOf(
			OperationCancelledError,
		);
	});

	it("ends at once on a proposal", async () => {
		const proposal = { object: "proposal", id: "p1" };
		const { api } = server([], {
			first: accepted("/approvals/p1", proposal),
		});

		const error = await rejectionOf(api.render());

		expect(error).toBeInstanceOf(ApprovalRequiredError);
		expect(error).toMatchObject({ proposal, location: "/approvals/p1" });
	});

	it("reads again after passing failures, up to five in a row", async () => {
		const busy = () => json(503, { message: "busy" });
		const later = busy();
		later.headers.set("Retry-After", "3");
		const ok = server([new TypeError("offline"), later, done()]);
		const heard: number[] = [];
		ok.api.onResponseError(({ response }) => {
			heard.push(response.status);
		});

		expect(await ok.api.render()).toEqual({ url: "u" });
		expect(waits).toEqual([2000, 2000, 3000]);
		expect(heard).toEqual([]);

		const down = server([busy(), busy(), busy(), busy(), busy(), done()]);
		expect((await rejectionOf(down.api.render())).message).toContain("503");
		expect(down.fake.requests).toHaveLength(6);

		const offline = server([1, 2, 3, 4, 5].map(() => new TypeError("offline")));
		expect((await rejectionOf(offline.api.render())).message).toBe("offline");
	});

	it("does not read again after another failure", async () => {
		const { api, fake } = server([json(404, { message: "gone" }), done()]);

		expect((await rejectionOf(api.render())).message).toContain("404");
		expect(fake.requests).toHaveLength(2);
	});

	it("stops waiting on an aborted signal, at every step", async () => {
		const reason = new Error("enough");
		const before = server([done()]);
		expect(
			await rejectionOf(
				before.api.render({ signal: AbortSignal.abort(reason) }),
			),
		).toBe(reason);
		expect(before.fake.requests).toHaveLength(1);

		const during = server([json(200, operation()), done()]);
		const controller = new AbortController();
		expect(
			await rejectionOf(
				during.api.render({
					signal: controller.signal,
					onProgress: () => controller.abort(reason),
				}),
			),
		).toBe(reason);
		expect(during.fake.requests).toHaveLength(1);
	});
});

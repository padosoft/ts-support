import {
	auth,
	createFetch,
	dedupe,
	type FetchPolicy,
	retry,
	timeout,
} from "../../src/client/fetch/index";
import {
	ConnectionError,
	ContractClient,
	type EndpointDescriptor,
} from "../../src/client/index";
import { callOperation } from "../../src/client/operations";
import { callPages } from "../../src/client/pages";
import { openStream } from "../../src/client/streams";
import { type Case, equal, fake, json, rejection } from "./harness";

const read: EndpointDescriptor & { readonly id: "a.b" } = {
	body: "empty",
	id: "a.b",
	method: "GET",
	path: "/redirect",
	responses: { 200: "json" },
};

/** The same server under another name, so another origin. */
const elsewhere = (baseUrl: string) =>
	baseUrl.replace("127.0.0.1", "localhost");

/** How often the server was asked, and how often a redirect was followed. */
const counts = async (baseUrl: string, run: string) =>
	await (await fetch(`${baseUrl}/count?run=${run}`)).json();

const reasonOf = (error: unknown) =>
	error instanceof ConnectionError ? error.reason : String(error);

/** An answer as `fetch` gives it after following a redirect. */
const followed = (status: number, url: string): Response =>
	Object.defineProperties(json(status, {}), {
		redirected: { value: true },
		url: { value: url },
	});

/** Checks that redirects are not followed. */
export const redirectCases: readonly Case[] = [
	[
		"the client follows no redirect, to its own origin or another",
		async (baseUrl) => {
			for (const status of [301, 302, 303, 307, 308]) {
				for (const [name, target] of [
					["same", baseUrl],
					["other", elsewhere(baseUrl)],
				]) {
					for (const method of ["GET", "POST"] as const) {
						const run = `${status}-${name}-${method}-${Math.random()}`;
						const client = new ContractClient({
							baseUrl,
							dedupe: dedupe(),
							headers: { "x-api-key": "test-only" },
							retry: retry(),
							timeout: timeout({ ms: 20_000 }),
						});
						// one combination after the other
						const result = await client.run(
							{ ...read, body: method === "POST" ? "json" : "empty", method },
							{
								body: {},
								query: { run, status, to: `${target}/landed?run=${run}` },
							},
						);
						equal(
							!result.ok && reasonOf(result.error),
							"unexpectedAnswer",
							run,
						);
						equal(await counts(baseUrl, run), { asked: 1, landed: 0 }, run);
					}
				}
			}
		},
	],
	[
		"streams, pages and operations follow none either",
		async (baseUrl) => {
			const client = new ContractClient({ baseUrl });
			const query = (run: string) => ({
				run,
				status: 307,
				to: `${elsewhere(baseUrl)}/landed?run=${run}`,
			});
			const iterate = async (source: AsyncIterable<unknown>) => {
				for await (const _item of source) {
					break;
				}
			};
			const stream = `stream-${Math.random()}`;
			const streamed = await rejection(
				iterate(
					openStream(
						client,
						{ ...read, events: ["changed"] },
						{ query: query(stream) },
					),
				),
			);
			equal(reasonOf(streamed), "unexpectedAnswer");
			equal(await counts(baseUrl, stream), { asked: 1, landed: 0 });

			const pages = `pages-${Math.random()}`;
			const paged = await rejection(
				iterate(
					callPages(
						client,
						read,
						{ cursor: "cursor", items: "items", next: "next", style: "cursor" },
						{ query: query(pages) },
					).items(),
				),
			);
			equal(reasonOf(paged), "unexpectedAnswer");
			equal(await counts(baseUrl, pages), { asked: 1, landed: 0 });

			const work = `operation-${Math.random()}`;
			const waited = await rejection(
				callOperation(
					client,
					{ ...read, path: "/operation", responses: { 202: "json" } },
					{ query: query(work) },
				).wait(),
			);
			equal(reasonOf(waited), "unexpectedAnswer");
			equal(await counts(baseUrl, work), { asked: 1, landed: 0 });
		},
	],
	[
		"a 304 is not a redirect",
		async () => {
			const { runtime } = fake(() => new Response(null, { status: 304 }));
			const client = new ContractClient({
				baseUrl: "http://api.test",
				runtime,
			});
			const result = await client.run(
				{ ...read, responses: { 304: "empty" } },
				{},
			);
			equal(result.ok, true);
		},
	],
	[
		"the client asks a `fetch` not to follow, and refuses one that did",
		async () => {
			const seen: unknown[] = [];
			const client = new ContractClient({
				baseUrl: "http://api.test",
				runtime: {
					...fake(() => json(200, {})).runtime,
					fetch: async (input, init) => {
						// The request says it, so there is no second argument.
						seen.push(init?.redirect, (input as Request).redirect);
						return followed(200, "http://other.test/a");
					},
				},
			});
			const result = await client.run(read, {});
			equal(!result.ok && reasonOf(result.error), "unexpectedAnswer");
			equal(seen, [undefined, "manual"]);
		},
	],
	[
		"after a redirect to another origin, nothing is renewed or sent again",
		async () => {
			let refreshed = 0;
			for (const status of [401, 503]) {
				const { calls, runtime } = fake(() =>
					followed(status, "http://other.test/a"),
				);
				const send = createFetch({
					policies: [
						auth({
							getToken: () => "token",
							refresh: () => {
								refreshed += 1;
							},
						}),
						retry(),
					],
					runtime,
				});
				// one status after the other
				const response = await send("http://api.test/a");
				equal([response.status, calls.length, refreshed], [status, 1, 0]);
			}
		},
	],
	[
		"a stream that has moved by its reconnection is not followed",
		async (baseUrl) => {
			const run = `moving-${Math.random()}`;
			const seen: string[] = [];
			const client = new ContractClient({ baseUrl });
			const error = await rejection(
				(async () => {
					for await (const event of openStream(
						client,
						{ ...read, events: ["changed"], path: "/moving/redirect" },
						{
							query: {
								run,
								to: `${elsewhere(baseUrl)}/landed?run=${run}`,
							},
						},
					)) {
						seen.push((event as { type: string }).type);
					}
				})(),
			);
			equal([seen, reasonOf(error)], [["changed"], "unexpectedAnswer"]);
			equal(await counts(baseUrl, run), { asked: 2, landed: 0 });
		},
	],
	[
		"a policy that makes a new request, or a pipeline as `fetch`, follows none",
		async (baseUrl) => {
			const rebuild: FetchPolicy = {
				name: "rebuild",
				// Keeps nothing but the address, the method and the headers.
				wrap: (next) => (request) =>
					next(
						new Request(request.url, {
							headers: request.headers,
							method: request.method,
						}),
					),
			};
			// What the client can promise for each: whether the other server is reached.
			const setups = [
				{ landed: 0, options: { policies: [rebuild] } },
				{
					landed: 0,
					options: { fetch: createFetch({ policies: [dedupe(), retry()] }) },
				},
				// Out of reach: the pipeline is the caller's and drops the option.
				// The answer is still refused.
				{
					landed: 1,
					options: { fetch: createFetch({ policies: [rebuild] }) },
				},
			];
			for (const { landed, options } of setups) {
				const run = `rebuilt-${Math.random()}`;
				const client = new ContractClient({ baseUrl, ...options });
				// one setup after the other
				const result = await client.run(read, {
					query: {
						run,
						status: 307,
						to: `${elsewhere(baseUrl)}/landed?run=${run}`,
					},
				});
				equal(!result.ok && reasonOf(result.error), "unexpectedAnswer", run);
				equal(await counts(baseUrl, run), { asked: 1, landed }, run);
			}
		},
	],
];

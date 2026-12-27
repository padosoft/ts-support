import { checkKeys, type KeyList } from "../check-keys";
import type {
	Contract,
	EndpointDetails,
	ErrorConfig,
	ProblemExtra,
} from "../index";
import { builtInErrors, ContractError, listEndpoints } from "../index";

import { bearerChallenge, checkAccess } from "./access";
import type { Call, Progress } from "./call";
import { canonicalJson } from "./canonical";
import { readLastEventId } from "./event-stream";
import type { Handler, Reply, ReplyInit } from "./handler";
import { withoutBody } from "./head";
import { actOnce, fingerprintOf } from "./idempotent";
import { matchesIfMatch } from "./if-match";
import type { CheckHandlers, ContractServer, ServerOptions } from "./options";
import { decide } from "./policy-step";
import {
	checkCallers,
	checkPorts,
	type DeclaredNames,
	listDeclaredNames,
	type StrictSchemas,
	toStrictSchemas,
} from "./port-checks";
import {
	createProblems,
	failWith,
	newInstance,
	problemResponse,
} from "./problems";
import { rateLimitHeaders } from "./rate-limit";
import { readRequest } from "./read-request";
import { readIfMatch, readKey } from "./request-checks";
import { addDeprecationHeaders, buildResponse } from "./response";
import { createRouter } from "./router";

const DEFAULT_MAX_JSON_BYTES = 1_000_000;

const SERVER_KEYS: KeyList<ServerOptions<unknown, unknown>> = {
	allowAnyCaller: true,
	authorize: true,
	basePath: true,
	converters: true,
	createContext: true,
	heartbeatMs: true,
	idempotencyStore: true,
	maxJsonBytes: true,
	onError: true,
	policy: true,
	rateLimiter: true,
	resolveActor: true,
	securitySchemes: true,
	subjectResolver: true,
};

/**
 * Joins a contract and its handlers into a server built on web standards.
 * It runs on Bun, Node, Cloudflare Workers and anywhere `Request` exists.
 *
 * Forgetting a handler is a type error that names the missing endpoints.
 *
 * @throws {Error} When two handlers implement the same endpoint, or one implements none.
 * @example
 * const server = implement(apiContract, [...bookHandlers, ...authorHandlers], {
 *   createContext: () => ({ store }),
 *   onError: (error) => logger.error("Unexpected failure", { error }),
 * });
 * Bun.serve({ fetch: (request) => server.fetch(request) });
 */
export const implement = <
	Api extends Contract,
	const Handlers extends readonly Handler<string, never>[],
	Context,
	Env = unknown,
>(
	contract: Api,
	handlers: CheckHandlers<Api, Handlers> & Handlers,
	options: ServerOptions<Context, Env>,
): ContractServer<Env> => {
	checkKeys(options, SERVER_KEYS, "the options of implement");
	const endpoints = listEndpoints(contract);
	const byId = new Map<string, Handler<string, never>>();

	for (const handler of handlers) {
		if (byId.has(handler.id)) {
			throw new Error(`Expected one handler for "${handler.id}", found two.`);
		}

		byId.set(handler.id, handler);
	}

	const strict = new Map<string, StrictSchemas | undefined>();
	const declared = new Map<string, DeclaredNames>();

	for (const endpoint of endpoints) {
		if (!byId.has(endpoint.id)) {
			throw new Error(`Expected a handler for "${endpoint.id}", found none.`);
		}

		checkPorts(endpoint, options);
		strict.set(endpoint.id, toStrictSchemas(endpoint, options.converters));

		if (endpoint.idempotency) {
			declared.set(
				endpoint.id,
				listDeclaredNames(endpoint, options.converters),
			);
		}
	}
	checkCallers(endpoints, options);
	const match = createRouter(endpoints);
	// A final slash, or "/" alone, means the same as leaving it out.
	const basePath = (options.basePath ?? "").replace(/\/+$/u, "");
	const { conventions } = contract.def;
	const { expected, toProblem } = createProblems(conventions, options.onError);
	const challenge = bearerChallenge(
		options.securitySchemes,
		contract.def.title,
	);

	/** Load the subject, ask the policy, run the handler: in this order. */
	const act = async (
		call: Call<Context>,
		progress: Progress,
	): Promise<Response> => {
		const { actor, context, endpoint, ifMatch, input, instance, request } =
			call;
		const subject = await options.subjectResolver?.resolve({
			actor,
			context,
			endpoint,
			input,
		});

		if (
			ifMatch !== undefined &&
			subject?.etag !== undefined &&
			!matchesIfMatch(ifMatch, subject.etag)
		) {
			throw new ContractError(builtInErrors.preconditionFailed);
		}

		const held = await decide(call, subject, progress, options.policy);

		if (held) {
			return held;
		}

		// SAFETY: `implement` accepts only handlers written for this contract, and their context comes from `createContext`.
		const handler = byId.get(endpoint.id) as
			| Handler<string, Context>
			| undefined;

		if (!handler) {
			throw new Error(`Expected a handler for "${endpoint.id}", found none.`);
		}

		progress.phase = "handler";
		const reply = await handler.run({
			actor,
			context,
			fail: (code: string, extra?: ProblemExtra): never =>
				failWith(endpoint, conventions, code, extra),
			ifMatch,
			input,
			lastEventId: readLastEventId(request),
			reply: (status: number, body?: unknown, init?: ReplyInit): Reply => ({
				body,
				endpointId: endpoint.id,
				headers: new Headers(init?.headers),
				status,
			}),
			request,
			subject,
		});
		progress.phase = "answered";

		return await buildResponse(endpoint, reply, request, {
			heartbeatMs: options.heartbeatMs,
			onError: (error) => options.onError(error, endpoint, instance),
		});
	};
	const run = async (
		endpoint: EndpointDetails,
		request: Request,
		params: Readonly<Record<string, string>>,
		env: Env | undefined,
		instance: string,
		headers: Headers,
	): Promise<Response> => {
		const context = await options.createContext({ endpoint, env, request });
		const actor = await options.resolveActor?.({ context, endpoint, request });
		checkAccess(endpoint, {
			actor,
			challenge,
			knowsCallers: options.resolveActor !== undefined,
			request,
		});
		await options.authorize?.({ actor, context, endpoint, request });

		const limit = await options.rateLimiter?.check({
			actor,
			context,
			endpoint,
			request,
		});

		if (limit) {
			for (const [name, value] of Object.entries(rateLimitHeaders(limit))) {
				headers.set(name, value);
			}

			if (!limit.allowed) {
				throw new ContractError(builtInErrors.rateLimited, {
					headers: rateLimitHeaders(limit),
				});
			}
		}

		const key = readKey(endpoint, request);
		const ifMatch = readIfMatch(endpoint, request);
		const { input, rawBody } = await readRequest(endpoint, request, params, {
			codes: conventions !== undefined,
			maxJsonBytes: options.maxJsonBytes ?? DEFAULT_MAX_JSON_BYTES,
			strict: strict.get(endpoint.id),
		});
		const call: Call<Context> = {
			actor,
			context,
			endpoint,
			ifMatch,
			input,
			instance,
			request,
		};

		if (key === undefined || !options.idempotencyStore) {
			return await act(call, { phase: "before" });
		}

		const scope = canonicalJson([
			actor?.tenant ?? null,
			actor?.type ?? null,
			actor?.id ?? null,
			endpoint.id,
		]);

		return await actOnce({
			act,
			call,
			expected,
			fingerprint: await fingerprintOf(
				request,
				ifMatch,
				rawBody,
				declared.get(endpoint.id),
			),
			key: { key, scope },
			onError: options.onError,
			store: options.idempotencyStore,
			toProblem,
		});
	};

	const handle: ContractServer<Env>["handle"] = async (
		endpoint,
		request,
		params,
		env,
	) => {
		const instance = newInstance();
		const headers = new Headers();
		let response: Response;

		if (request.method === "HEAD" && endpoint.stream) {
			// There is nothing to say about a stream without opening it.
			return await withoutBody(
				refuse(builtInErrors.methodNotAllowed.def, {
					allow: "GET",
				}),
			);
		}

		try {
			response = await run(endpoint, request, params, env, instance, headers);
		} catch (error) {
			response = toProblem(error, endpoint, instance);
		}

		addDeprecationHeaders(endpoint, headers);

		// Every 401 names how to sign in, also one thrown by the application.
		if (
			challenge &&
			response.status === 401 &&
			!response.headers.has("www-authenticate")
		) {
			headers.set("www-authenticate", challenge);
		}

		for (const [name, value] of headers) {
			response.headers.set(name, value);
		}

		return request.method === "HEAD" ? await withoutBody(response) : response;
	};

	const refuse = (error: ErrorConfig, headers?: Record<string, string>) =>
		problemResponse(error, { instance: newInstance() }, headers, conventions);

	/** The path below `basePath`, or `undefined` when there is no such path. */
	const pathOf = (request: Request): string | undefined => {
		const { pathname } = new URL(request.url);

		if (basePath === "") {
			return pathname;
		}

		return pathname === basePath ||
			(pathname.startsWith(`${basePath}/`) && pathname !== `${basePath}/`)
			? pathname.slice(basePath.length)
			: undefined;
	};

	const refuseRoute = (allow: readonly string[]): Response =>
		allow.length > 0
			? refuse(builtInErrors.methodNotAllowed.def, { allow: allow.join(", ") })
			: refuse(builtInErrors.routeNotFound.def);

	const unmatched = (request: Request): Response => {
		const path = pathOf(request);
		const found = path === undefined ? undefined : match(request.method, path);

		return refuseRoute(found && !found.endpoint ? found.allow : []);
	};

	return {
		basePath,
		endpoints,
		fetch: async (request, env) => {
			const path = pathOf(request);
			const found =
				path === undefined ? undefined : match(request.method, path);

			if (found?.endpoint) {
				return await handle(found.endpoint, request, found.params, env);
			}

			const response = refuseRoute(found?.allow ?? []);

			return request.method === "HEAD" ? await withoutBody(response) : response;
		},
		handle,
		unmatched,
	};
};

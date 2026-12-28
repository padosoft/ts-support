import {
	createMemoryIdempotencyStore,
	implement,
} from "../../src/server/index";
import {
	type Context,
	featureApi,
	handlers,
	readActor,
} from "../feature-fixture";

export const BASE = "http://notes.test";

/** The server of the feature fixture, asked in the same process. */
export const serve = () => {
	const context: Context = { runs: [] };
	const sent: Request[] = [];
	const server = implement(featureApi, handlers, {
		createContext: () => context,
		idempotencyStore: createMemoryIdempotencyStore(),
		onError: () => undefined,
		policy: {
			decide: ({ actor, description }) =>
				actor?.type === "agent"
					? {
							decision: "ask",
							location: "/proposals/1",
							proposal: {
								object: "proposal",
								operation_url: null,
								status: "pending",
								summary: description ?? "",
							},
						}
					: { decision: "allow" },
		},
		resolveActor: readActor,
		subjectResolver: {
			resolve: ({ endpoint }) =>
				endpoint.concurrency ? { etag: "1" } : undefined,
		},
	});
	const fetch = async (request: Request): Promise<Response> => {
		sent.push(request);
		return await server.fetch(request);
	};
	return { context, fetch, sent };
};

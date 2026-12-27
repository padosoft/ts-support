import { runSuite } from "./suite";

/** Runs the suite in workerd. */
export default {
	fetch: async (request: Request): Promise<Response> =>
		Response.json(
			await runSuite(new URL(request.url).searchParams.get("server") ?? ""),
		),
};

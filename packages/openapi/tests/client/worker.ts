import { runSuite } from "./suite";

/** Runs the suite in workerd. */
export default {
	fetch: async (): Promise<Response> => Response.json(await runSuite()),
};

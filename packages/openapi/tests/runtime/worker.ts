import { runSuite } from "./suite";

export default {
	fetch: async (): Promise<Response> => Response.json(await runSuite()),
};

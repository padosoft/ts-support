import { afterAll, beforeAll, test } from "bun:test";

import { startServer } from "./server";
import { cases } from "./suite";

let server: Awaited<ReturnType<typeof startServer>>;

beforeAll(async () => {
	server = await startServer();
});
afterAll(() => server.close());

for (const [name, run] of cases) {
	test(name, () => run(server.url), 20_000);
}

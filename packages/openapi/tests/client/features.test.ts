import { test } from "bun:test";

import { cases } from "./suite";

for (const [name, run] of cases) {
	test(name, () => run(""), 20_000);
}

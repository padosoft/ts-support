import { authCases } from "./auth.cases";
import { dedupeCases } from "./dedupe.cases";
import { endToEndCases } from "./end-to-end.cases";
import { eventStreamCases } from "./event-stream.cases";
import { findingCases } from "./findings.cases";
import type { Case } from "./harness";
import { pipelineCases } from "./pipeline.cases";
import { redirectCases } from "./redirect.cases";
import { retryCases } from "./retry.cases";

/** Every case, in every runtime. */
export const cases: readonly Case[] = [
	...pipelineCases,
	...redirectCases,
	...retryCases,
	...authCases,
	...dedupeCases,
	...eventStreamCases,
	...endToEndCases,
	...findingCases,
];

/** How many cases ran and what failed, for runtimes without a test runner. */
export const runSuite = async (baseUrl: string) => {
	const failures: string[] = [];
	for (const [name, run] of cases) {
		try {
			// cases share globals, so one at a time
			await run(baseUrl);
		} catch (error) {
			failures.push(`${name}: ${error instanceof Error ? error.stack : error}`);
		}
	}
	return { failures, ran: cases.length };
};

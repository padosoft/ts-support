import type { Case } from "../fetch/harness";
import { coreCases } from "./core.cases";
import { featureCases } from "./features.cases";

/** Every case, in every runtime. */
export const cases: readonly Case[] = [...coreCases, ...featureCases];

/** How many cases ran and what failed, for runtimes without a test runner. */
export const runSuite = async () => {
	const failures: string[] = [];
	for (const [name, run] of cases) {
		try {
			// cases share globals, so one at a time
			await run("");
		} catch (error) {
			failures.push(`${name}: ${error instanceof Error ? error.stack : error}`);
		}
	}
	return { failures, ran: cases.length };
};

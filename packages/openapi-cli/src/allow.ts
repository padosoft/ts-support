import type { AllowList } from "./definitions";
import { createFinding, type Finding } from "./findings";
import { PAGES } from "./pages";

const UNSILENCEABLE = new Set(["invalid_allow", "unused_allow"]);

/**
 * Removes the findings that the definitions allow, and reports entries that are
 * wrong or, when `reportUnused` is set, that silence nothing.
 */
export const applyAllow = (
	findings: readonly Finding[],
	lists: readonly AllowList[],
	{ reportUnused }: { readonly reportUnused: boolean },
): readonly Finding[] => {
	const extra: Finding[] = [];
	const silenced = new Set<Finding>();
	for (const { endpointId, endpointIds, entries } of lists) {
		for (const { code, reason } of entries) {
			if (
				typeof code !== "string" ||
				typeof reason !== "string" ||
				!reason.trim() ||
				!Object.hasOwn(PAGES, code) ||
				UNSILENCEABLE.has(code)
			) {
				extra.push(
					createFinding({
						code: "invalid_allow",
						endpoint: endpointId,
						fix: "Write the code of a finding and why it is fine here.",
						message: `The allow entry ${JSON.stringify({ code, reason })} has no known code or no reason.`,
						severity: "error",
					}),
				);
				continue;
			}
			const matches = findings.filter(
				(finding) =>
					finding.code === code && endpointIds.includes(finding.endpoint ?? ""),
			);
			for (const match of matches) {
				silenced.add(match);
			}
			if (matches.length === 0 && reportUnused) {
				extra.push(
					createFinding({
						code: "unused_allow",
						endpoint: endpointId,
						fix: "Delete the allow entry.",
						message: `Nothing reports "${code}" here any more.`,
						severity: "warning",
					}),
				);
			}
		}
	}
	return [...findings.filter((finding) => !silenced.has(finding)), ...extra];
};

import { describeInput } from "../describe-endpoint";
import type { Finding } from "../findings";
import type { EndpointContext } from "./context";

const PLACEHOLDER = /\bTODO\b/u;

/** Checks the summary, the description and the descriptions of the input fields. */
export const checkTexts = ({
	endpoint,
	report,
	request,
}: EndpointContext): Finding[] => {
	const { description, summary } = endpoint;
	const findings: Finding[] = [];
	if (!summary.trim() || summary.endsWith(".")) {
		findings.push(
			report({
				code: "invalid_summary",
				fix: "Write a short sentence without a final dot.",
				keys: ["summary"],
				message: "The summary is empty or ends with a dot.",
				severity: "error",
			}),
		);
	}
	if (!description.trim() || description.trim() === summary.trim()) {
		findings.push(
			report({
				code: "invalid_description",
				fix: "Say what the endpoint returns or changes, and when to use it.",
				keys: ["description"],
				message: "The description is empty or repeats the summary.",
				severity: "error",
			}),
		);
	}
	const texts = [
		["summary", summary],
		["description", description],
		...Object.values(endpoint.declaredResponse).map((response) => [
			"responses",
			response.description,
		]),
	];
	for (const [key = "", text = ""] of texts) {
		if (PLACEHOLDER.test(text)) {
			findings.push(
				report({
					code: "placeholder_text",
					fix: "Replace the TODO with the real text.",
					keys: [key],
					message: `A text of "${key}" still says TODO.`,
				}),
			);
		}
	}
	for (const field of describeInput(request).fields) {
		if (!field.description) {
			findings.push(
				report({
					code: "missing_field_description",
					fix: 'Add .describe("...") that says what the field means to the caller.',
					keys: [field.path.split(".").at(-1) ?? field.path],
					message: `The field ${field.path} has no description.`,
					severity: "error",
				}),
			);
		}
	}
	return findings;
};

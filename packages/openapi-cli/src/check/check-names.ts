import { builtInErrors, type NameCase } from "@padosoft/openapi";

import type { Finding } from "../findings";
import {
	listAnswerSchemas,
	listFieldNames,
	listRequestSchemas,
} from "./check-schemas";
import { type EndpointContext, strictSeverity } from "./context";

/** The form of names in each case. */
export const CASES: Readonly<Record<NameCase, RegExp>> = {
	camelCase: /^[a-z][A-Za-z0-9]*$/u,
	snake_case: /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/u,
};

const BUILT_IN = new Set<string>(
	Object.values(builtInErrors).map(({ def }) => def.code),
);

const isBuiltIn = (code: string): boolean =>
	BUILT_IN.has(
		code.replaceAll(/_([a-z])/gu, (_match, letter: string) =>
			letter.toUpperCase(),
		),
	);

const checkCases = (context: EndpointContext): Finding[] => {
	const { endpoint, report } = context;
	const conventions = endpoint.conventions?.def;
	if (!conventions) {
		return [];
	}
	const { codeCase = "camelCase", fieldCase = "camelCase" } = conventions;
	const parts = [
		...listRequestSchemas(context).filter(
			([part]) => part !== "headers" && part !== "cookies",
		),
		...listAnswerSchemas(context),
	];
	const fields = new Map(
		parts
			.flatMap(([part, schema]) => listFieldNames(part, schema))
			.filter(([name]) => !CASES[fieldCase].test(name))
			.map(([name, dotted]) => [dotted, name]),
	);
	return [
		...[...fields].map(([dotted, name]) =>
			report({
				code: "field_case",
				fix: `Rename it in ${fieldCase}.`,
				keys: [name],
				message: `The field ${dotted} is not in ${fieldCase}.`,
			}),
		),
		...Object.keys(endpoint.error)
			.filter((code) => !(isBuiltIn(code) || CASES[codeCase].test(code)))
			.map((code) =>
				report({
					code: "code_case",
					fix: `Write the code in ${codeCase}.`,
					keys: ["errors"],
					message: `The error code "${code}" is not in ${codeCase}.`,
				}),
			),
	];
};

const VERBS = new Set(
	"accept add approve archive assign cancel check clone close confirm create delete disable download duplicate edit enable execute export fetch find generate get import invite list lock make move open pause publish read refresh reject remove rename resend reset restore resume retry revoke run save search send set start stop submit sync unarchive unlock unpublish update upload validate verify write".split(
		" ",
	),
);

const PLURALS = new Set([
	"children",
	"criteria",
	"data",
	"feedback",
	"information",
	"media",
	"metadata",
	"people",
]);

const firstWord = (segment: string): string =>
	segment.split(/[-_.]|(?<=[a-z0-9])(?=[A-Z])/u)[0]?.toLowerCase() ?? "";

const checkPath = ({
	config,
	endpoint,
	report,
}: EndpointContext): Finding[] => {
	const actions = new Set(config.actions);
	const segments = endpoint.path.split("/").filter(Boolean);
	return segments.flatMap((segment, index) => {
		if (segment.startsWith("{") || actions.has(segment)) {
			return [];
		}
		const findings: Finding[] = [];
		if (VERBS.has(firstWord(segment))) {
			findings.push(
				report({
					code: "verb_in_path",
					fix: `Name the thing and let the method say what happens, or add "${segment}" to \`actions\` in openapi.config.ts.`,
					keys: ["path"],
					message: `The path ${endpoint.path} has the verb "${segment}".`,
					severity: strictSeverity(endpoint),
				}),
			);
		}
		const word = segment.split(/[-_]/u).at(-1) ?? segment;
		if (
			segments[index + 1]?.startsWith("{") &&
			!word.endsWith("s") &&
			!PLURALS.has(word)
		) {
			findings.push(
				report({
					code: "singular_collection",
					fix: "Use the plural noun for the collection.",
					keys: ["path"],
					message: `The path ${endpoint.path} has "${segment}" before an id.`,
					severity: "warning",
				}),
			);
		}
		return findings;
	});
};

/** Checks the case of fields and codes, and the nouns of the path. */
export const checkNames = (context: EndpointContext): Finding[] => [
	...checkCases(context),
	...checkPath(context),
];

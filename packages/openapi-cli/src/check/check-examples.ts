import { isBinary, validateSchema } from "@padosoft/openapi/internal";

import type { Finding } from "../findings";
import { isRecord } from "../json";
import { walkSchema } from "../walk-schema";
import { listAnswerSchemas, listRequestSchemas } from "./check-schemas";
import type { EndpointContext } from "./context";

const SECRETS: readonly RegExp[] = [
	/AKIA[0-9A-Z]{16}/u,
	/\b(?:sk|rk|pk)[-_](?:live|proj|test|ant)[-_][\w-]{10,}/u,
	/\bsk-[A-Za-z0-9]{20,}/u,
	/\bgh[opsur]_[A-Za-z0-9]{20,}/u,
	/\bgithub_pat_\w{20,}/u,
	/\bxox[abprs]-[A-Za-z0-9-]{10,}/u,
	/\bAIza[\w-]{30,}/u,
	/\beyJ[\w-]{8,}\.eyJ[\w-]{8,}\.[\w-]{8,}/u,
	/-----BEGIN [A-Z ]*PRIVATE KEY-----/u,
];

const SECRET_KEY =
	/(?:password|secret|api_?key|access_?token|refresh_?token)$/iu;
const PLACEHOLDER =
	/example|your[-_ ]|placeholder|redacted|dummy|\*{3}|x{4}|<.*>|\.{3}|…/iu;
const EMAIL = /[\w.+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)/gu;
const SAFE_DOMAIN =
	/(?:^|\.)(?:example\.(?:com|net|org|edu)|example|test|invalid|localhost)$/iu;

/** The texts in a value, each with the name of the key that holds it. */
const listTexts = (value: unknown, key = ""): [string, string][] => {
	if (typeof value === "string") {
		return [[key, value]];
	}
	if (Array.isArray(value)) {
		return value.flatMap((item) => listTexts(item, key));
	}
	return isRecord(value)
		? Object.entries(value).flatMap(([name, item]) => listTexts(item, name))
		: [];
};

/** Findings for secrets and real email addresses in a value of an example. */
export const findLeaks = (
	report: EndpointContext["report"],
	where: string,
	value: unknown,
): Finding[] => {
	const findings: Finding[] = [];
	const texts = listTexts(value);
	const secret = texts.some(
		([key, text]) =>
			SECRETS.some((pattern) => pattern.test(text)) ||
			(SECRET_KEY.test(key) && text.length >= 12 && !PLACEHOLDER.test(text)),
	);
	if (secret) {
		findings.push(
			report({
				code: "secret_in_example",
				fix: 'Replace it with an obvious placeholder such as "your-api-key". If it was real, revoke it.',
				keys: ["examples"],
				message: `${where} holds what looks like a secret.`,
			}),
		);
	}
	const personal = texts.some(([, text]) =>
		[...text.matchAll(EMAIL)].some(
			([, domain = ""]) => !SAFE_DOMAIN.test(domain),
		),
	);
	if (personal) {
		findings.push(
			report({
				code: "personal_email_in_example",
				fix: "Use an address at example.com.",
				keys: ["examples"],
				message: `${where} holds an email address that may be a real one.`,
			}),
		);
	}
	return findings;
};

/** Checks that responses have examples, that they are valid and that they hold nothing private. */
export const checkExamples = async (
	context: EndpointContext,
): Promise<Finding[]> => {
	const { endpoint, report } = context;
	const findings: Finding[] = [];
	for (const [status, { body, examples }] of Object.entries(
		endpoint.declaredResponse,
	)) {
		for (const { def } of examples ?? []) {
			findings.push(
				...findLeaks(report, `The example "${def.name}"`, def.value),
			);
		}
		if (!body || isBinary(body)) {
			continue;
		}
		if (!examples || examples.length === 0) {
			findings.push(
				report({
					code: "missing_example",
					fix: "Add one with defineExample. It is used by the docs and the mock server.",
					keys: ["responses"],
					message: `Response ${status} has no example.`,
					severity: "error",
				}),
			);
		}
		for (const { def } of examples ?? []) {
			const { issues } = await validateSchema(body, def.value);
			if (issues) {
				findings.push(
					report({
						code: "invalid_example",
						fix: "Correct the example.",
						keys: ["examples"],
						message: `Example "${def.name}" does not match its schema: ${JSON.stringify(issues)}.`,
						severity: "error",
					}),
				);
			}
		}
	}
	for (const [part, root] of [
		...listRequestSchemas(context),
		...listAnswerSchemas(context),
	]) {
		for (const { schema } of walkSchema(root)) {
			const { default: fallback, examples } = schema;
			findings.push(
				...findLeaks(report, `An example in the schema of ${part}`, [
					fallback,
					examples,
				]),
			);
		}
	}
	return [...new Map(findings.map((found) => [found.message, found])).values()];
};

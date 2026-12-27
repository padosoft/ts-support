import type { ApiModel, ModelEndpoint } from "@padosoft/openapi/model";

import { describeInput } from "../describe-endpoint";
import { isRecord, toList } from "../json";
import { createCallExample } from "./client-class";
import type { GroupNode } from "./group-tree";
import { flattenGroups } from "./group-tree";
import { writeInvalidation } from "./invalidate";
import { codeSpan, markdownLine, markdownText } from "./text";

type Follow = NonNullable<ApiModel["agentApproval"]>["follow"];

/** What the fields of an endpoint mean for a caller. */
const describeFeatures = (
	endpoint: ModelEndpoint,
	follow: Follow,
): string[] => {
	const lines: string[] = [];
	const { actors, approval, concurrency, idempotency, stability } = endpoint;
	if (actors) {
		lines.push(`- Callers: ${markdownLine(actors.join(", "))} only`);
	}
	if (stability === "preview") {
		lines.push("- Preview: it may still change");
	}
	if (idempotency) {
		lines.push(
			`- Idempotency (${idempotency}): the client makes the key. To repeat one action safely, give the same \`{ idempotencyKey }\``,
		);
	}
	if (concurrency) {
		lines.push(
			"- Needs `{ ifMatch }` as the last argument: the ETag of the version read",
		);
	}
	if (endpoint.pagination) {
		lines.push(
			"- Paged: await it for the first page, or iterate `.items()` or `.pages()`",
		);
	}
	if (approval) {
		lines.push(
			"- May answer 202: an agent's action can wait for a person's approval",
		);
		if (endpoint.operation && follow) {
			lines.push(
				"- `.waitForApproval()` waits for the decision and the result",
			);
		}
	}
	if (endpoint.operation) {
		lines.push("- Starts long work: `.wait()` gives its result");
	}
	if (endpoint.stream) {
		lines.push(
			`- Server-sent events (${markdownLine(Object.keys(endpoint.stream.events).join(", "))}): iterate with \`for await\`. A \`reset\` item means load the data again`,
		);
	}
	if (endpoint.deprecated) {
		lines.push(
			`- Deprecated, do not use in new code: ${markdownLine(endpoint.deprecated)}`,
		);
	}
	return lines;
};

const writeEndpoint = (endpoint: ModelEndpoint, follow: Follow): string => {
	const { fields } = describeInput(endpoint.request);
	const lines = [
		`### ${codeSpan(endpoint.id)} — ${markdownLine(endpoint.summary)}`,
		"",
		markdownText(endpoint.description),
		"",
		`- Request: ${codeSpan(`${endpoint.method} ${endpoint.path}`)}`,
		`- Answers: ${endpoint.responses
			.map(
				({ description, status }) => `${status} ${markdownLine(description)}`,
			)
			.join("; ")}`,
	];
	if (endpoint.scopes.length > 0) {
		lines.push(`- Scopes: ${markdownLine(endpoint.scopes.join(", "))}`);
	}
	lines.push(...describeFeatures(endpoint, follow));
	for (const { description, path, required } of fields) {
		lines.push(
			`- ${codeSpan(path)}${required ? "" : " (optional)"}: ${markdownLine(description ?? "")}`,
		);
	}
	for (const { code, description, resolution, status } of endpoint.errors) {
		lines.push(
			`- Error ${codeSpan(code)} (${status}): ${markdownLine(`${description} ${resolution}`)}`,
		);
	}
	lines.push("", "```ts", createCallExample(endpoint, follow), "```", "");
	return lines.join("\n");
};

type ModelEvent = NonNullable<ApiModel["events"]>[number];

/** The top fields of the `data` of an event. A union has no list of its own. */
const listDataFields = ({ data }: ModelEvent): string[] => {
	const properties = isRecord(data["properties"]) ? data["properties"] : {};
	const required = new Set(toList(data["required"]));
	return Object.entries(properties).map(([name, schema]) => {
		const description = isRecord(schema) ? schema["description"] : undefined;
		return `- ${codeSpan(`data.${name}`)}${required.has(name) ? "" : " (optional)"}: ${typeof description === "string" ? markdownLine(description) : ""}`;
	});
};

/** The events of the API, or nothing for an API without events. */
const writeEvents = ({ events = [], webhooks = [] }: ApiModel): string => {
	if (events.length === 0) {
		return "";
	}
	const sections = events.map((event) => {
		const { description, source, touches, wireType } = event;
		const lines = [
			`### ${codeSpan(wireType)}`,
			"",
			markdownText(description),
			"",
			`- Source: ${codeSpan(source)}`,
			...webhooks
				.filter((webhook) => webhook.wireType === wireType)
				.map(
					(webhook) =>
						`- Sent as a webhook: ${markdownLine(webhook.description)}`,
				),
			...(touches?.length
				? [`- Makes stale: ${touches.map(codeSpan).join(", ")}`]
				: []),
			...listDataFields(event),
		];
		return `${lines.join("\n")}\n`;
	});
	return `
## Events

${sections.join("\n")}`;
};

/** Writes the guide agents read before using the client. */
export const writeAgentDocs = (
	groups: readonly GroupNode[],
	clientName: string | undefined,
	model: ApiModel,
): string => {
	const {
		info: { description, title },
		scopes,
	} = model;
	const invalidation =
		clientName && writeInvalidation(model)
			? "\n- When an event arrives, give each key of `invalidateFor(event.type)` to `invalidateQueries`."
			: "";
	return `<!-- Generated by \`openapi generate\`. Do not edit: change the contract instead. -->
# ${markdownLine(title)} API client

${markdownText(description)}

## Rules

- Call the API only through ${clientName ? `\`${clientName}\`` : "its generated client"}. Never write \`fetch\` or request types by hand.
- \`await api.group.method(input)\` returns the data and throws \`ApiError\` or \`ConnectionError\`.
- \`await api.group.method(input).safe()\` never throws. Check \`ok\`, then \`status\` or \`error\`.
- Tell errors apart with \`error.is("code")\`, never by their text.
- In React use the generated \`*Queries\` with TanStack Query. Never write query keys by hand.${invalidation}
- To add or change an endpoint, edit the contract and run \`bun run openapi generate\`.

## Scopes

${Object.entries(scopes)
	.map(([name, meaning]) => `- ${codeSpan(name)}: ${markdownLine(meaning)}`)
	.join("\n")}

${flattenGroups(groups)
	.map(
		(group) =>
			`## ${markdownLine(group.title)} (${codeSpan(`api.${group.ids.join(".")}`)})\n\n${markdownText(group.description)}\n\n${group.endpoints
				.map((endpoint) => writeEndpoint(endpoint, model.agentApproval?.follow))
				.join("\n")}`,
	)
	.join("\n")}${writeEvents(model)}`;
};

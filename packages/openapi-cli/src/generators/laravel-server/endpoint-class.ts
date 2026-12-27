import { type BuiltEndpoint, type Context, classOf, PACKAGE } from "./context";
import { studly } from "./names";
import { createImports, type Imports, phpClass, phpString } from "./php";

const DEFINITION = `${PACKAGE}\\Definition`;

const agentOf = (
	{ placed: { endpoint } }: BuiltEndpoint,
	imports: Imports,
): string => {
	const { agent } = endpoint;
	const name = imports.use(`${DEFINITION}\\Agent`);
	if (!agent.expose) {
		return `${name}::closed(${agent.reason ? phpString(agent.reason) : ""})`;
	}
	const untrusted = agent.untrustedContent ? "untrustedContent: true" : "";
	if (agent.effect === "read") {
		return `${name}::read(${untrusted})`;
	}
	const describe =
		agent.effect === "write"
			? phpString(agent.describe ?? endpoint.summary)
			: agent.describe && phpString(agent.describe);
	const args = [describe, untrusted].filter(Boolean).join(", ");
	return `${name}::${agent.effect}(${args})`;
};

const paginationOf = (
	{ placed: { endpoint } }: BuiltEndpoint,
	imports: Imports,
): string | undefined => {
	const { pagination } = endpoint;
	if (!(pagination && "style" in pagination && pagination.style === "cursor")) {
		return undefined;
	}
	const { limits, request, response } = pagination;
	return `new ${imports.use(`${DEFINITION}\\CursorPagination`)}(cursorParameter: ${phpString(request.cursor)}, limitParameter: ${phpString(request.limit)}, nextField: ${phpString(response.next)}, defaultLimit: ${Math.trunc(limits?.default ?? 25)}, maxLimit: ${Math.trunc(limits?.max ?? 100)})`;
};

const deprecationOf = (
	{ placed: { endpoint } }: BuiltEndpoint,
	imports: Imports,
): string | undefined => {
	const { deprecation } = endpoint;
	if (!deprecation) {
		return undefined;
	}
	const { reason, replacement, since, sunset } = deprecation;
	const args = Object.entries({ since, sunset, replacement, reason }).flatMap(
		([name, value]) => (value ? [`${name}: ${phpString(value)}`] : []),
	);
	return `new ${imports.use(`${DEFINITION}\\Deprecation`)}(${args.join(", ")})`;
};

const list = (items: readonly string[]): string | undefined =>
	items.length > 0 ? `[${items.join(", ")}]` : undefined;

/** The `…Endpoint` class: the facts the runtime reads. */
export const writeEndpoint = (
	context: Context,
	built: BuiltEndpoint,
	proposal: string | undefined,
): string => {
	const { bodyRequired, namespace, placed, requestSchemas } = built;
	const { endpoint, isPublic, name, rules, subject } = placed;
	const declared = `${name}Endpoint`;
	const imports = createImports(namespace, declared);
	const contract = imports.use(`${DEFINITION}\\EndpointDefinition`);
	const result = imports.use(`${DEFINITION}\\Endpoint`);
	const reference = (of: string): string => `${imports.use(of)}::class`;
	const file = (value: string | undefined) => value && phpString(value);
	const exposedWrite =
		endpoint.agent.expose && endpoint.agent.effect !== "read";
	const args: [string, string | undefined][] = [
		["api", reference(context.api)],
		["id", phpString(endpoint.id)],
		["method", phpString(endpoint.method)],
		["path", phpString(endpoint.path)],
		["handler", reference(classOf(built, "Handler"))],
		["input", reference(classOf(built, "Input"))],
		["agent", agentOf(built, imports)],
		["scopes", isPublic ? undefined : list(endpoint.scopes.map(phpString))],
		[
			"actors",
			isPublic || !endpoint.actors
				? undefined
				: list(
						endpoint.actors.map(
							(actor) =>
								`${imports.use(`${PACKAGE}\\Identity\\ActorKind`)}::${studly(actor)}`,
						),
					),
		],
		["paramsSchema", file(requestSchemas.params)],
		["querySchema", file(requestSchemas.query)],
		["headersSchema", file(requestSchemas.headers)],
		["bodySchema", file(requestSchemas.body)],
		["bodyRequired", bodyRequired ? "true" : undefined],
		// The TypeScript client sends `application/json`, which the TypeScript server takes too.
		[
			"contentTypes",
			endpoint.method === "PATCH" && requestSchemas.body
				? "['application/merge-patch+json', 'application/json']"
				: undefined,
		],
		[
			"responses",
			`[${built.answers
				.map(
					(answer) =>
						`${Math.trunc(answer.status)} => ${answer.file === null ? "null" : phpString(answer.file)}`,
				)
				.join(", ")}]`,
		],
		["proposalSchema", !isPublic && exposedWrite ? file(proposal) : undefined],
		[
			"idempotency",
			endpoint.idempotency && !isPublic
				? `${imports.use(`${DEFINITION}\\IdempotencyMode`)}::${studly(endpoint.idempotency)}`
				: undefined,
		],
		["ifMatch", endpoint.concurrency && !isPublic ? "true" : undefined],
		[
			"subject",
			subject
				? `new ${imports.use(`${DEFINITION}\\SubjectRef`)}(${phpString(subject.kind)}, ${phpString(subject.parameter)})`
				: undefined,
		],
		["pagination", paginationOf(built, imports)],
		["deprecation", deprecationOf(built, imports)],
		[
			"serverRules",
			list(
				rules.map(
					(rule) => `${phpString(rule.name)} => ${phpString(rule.method)}`,
				),
			),
		],
		["errors", list(built.errors.map(reference))],
		[
			"access",
			isPublic ? `${imports.use(`${DEFINITION}\\Access`)}::Public` : undefined,
		],
	];
	const lines = args
		.flatMap(([key, value]) =>
			value === undefined ? [] : [`            ${key}: ${value},\n`],
		)
		.join("");
	return phpClass(
		namespace,
		imports,
		`final class ${declared} implements ${contract}
{
    public static function define(): ${result}
    {
        return new ${result}(
${lines}        );
    }
}
`,
	);
};

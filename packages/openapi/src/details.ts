import { canForbid, needsCaller } from "./access-rules";
import type { AgentApproval } from "./agent";
import { isBinary } from "./binary";
import { unionSchema } from "./composed-schema";
import type { Contract } from "./contract";
import type { Conventions } from "./conventions";
import type {
	ActorType,
	AgentPolicy,
	Deprecation,
	Endpoint,
	EndpointConfig,
	HttpMethod,
} from "./endpoint";
import {
	applyCodeCase,
	builtInErrors,
	type ErrorConfig,
	type ErrorDefinition,
} from "./error";
import type { EndpointGroup } from "./group";
import { type Operation, operationSchema } from "./operation";
import type { Pagination } from "./pagination";
import type { RequestConfig } from "./request";
import type { EndpointId, EndpointSource } from "./resolve-types";
import type { ResponseConfig } from "./response";
import { type Stream, streamSchema } from "./stream";

/** Everything about an endpoint at runtime, with what its groups and API add. */
export interface EndpointDetails {
	/** `public` when nobody needs to be signed in. */
	readonly access: "public" | undefined;
	readonly actors: readonly ActorType[] | undefined;
	readonly agent: AgentPolicy;
	/** Set when the action of an agent can wait for a person's approval. */
	readonly approval: AgentApproval | undefined;
	readonly concurrency: "if_match" | undefined;
	readonly conventions: Conventions | undefined;
	/** The responses written in the definition, without those the toolkit adds. */
	readonly declaredResponse: Readonly<Record<number, ResponseConfig>>;
	/** Reason and replacement, as one text. */
	readonly deprecated: string | undefined;
	/** Dates of the deprecation, when the definition gives them. */
	readonly deprecation: Deprecation | undefined;
	readonly description: string;
	readonly error: Readonly<Record<string, ErrorConfig>>;
	/** Ids of the groups that contain it, outermost first. */
	readonly groupIds: readonly string[];
	readonly id: string;
	readonly idempotency: "optional" | "required" | undefined;
	readonly method: HttpMethod;
	/** Key of the endpoint in its group. */
	readonly name: string;
	readonly operation: Operation | undefined;
	readonly pagination: Pagination | undefined;
	readonly path: string;
	readonly request: RequestConfig;
	/** Every response the endpoint can give on success. */
	readonly response: Readonly<Record<number, ResponseConfig>>;
	readonly scopes: readonly string[];
	readonly stability: "preview" | "stable";
	readonly stream: Stream | undefined;
	readonly summary: string;
}

interface Inherited {
	readonly approval?: AgentApproval | undefined;
	readonly conventions?: Conventions | undefined;
	readonly errors: readonly ErrorDefinition[];
	readonly groupIds: readonly string[];
	readonly path: string;
	readonly scopes: readonly string[];
}

const ROOT: Inherited = { errors: [], groupIds: [], path: "", scopes: [] };

/** The refusals of a caller, as the server makes them. */
const accessErrors = (def: EndpointConfig): ErrorConfig[] => [
	...(needsCaller(def) ? [builtInErrors.unauthorized.def] : []),
	...(canForbid(def) ? [builtInErrors.forbidden.def] : []),
];

/** Errors that come with a field of the endpoint. */
const featureErrors = ({
	concurrency,
	idempotency,
	stream,
}: EndpointConfig): ErrorConfig[] => {
	const found: ErrorDefinition[] = [];

	if (idempotency === "required") {
		found.push(builtInErrors.idempotencyKeyMissing);
	}

	if (idempotency) {
		found.push(
			builtInErrors.idempotencyKeyReused,
			builtInErrors.idempotencyInProgress,
		);
	}

	if (concurrency) {
		found.push(
			builtInErrors.preconditionFailed,
			builtInErrors.preconditionRequired,
		);
	}

	if (stream) {
		found.push(builtInErrors.positionExpired);
	}

	return found.map(({ def }) => def);
};

const addedResponses = (
	def: EndpointConfig,
	declared: Readonly<Record<number, ResponseConfig>>,
	approval: AgentApproval | undefined,
): Record<number, ResponseConfig> => {
	const responses: Record<number, ResponseConfig> = { ...declared };

	if (def.stream) {
		responses[200] = {
			body: streamSchema(def.stream),
			description: "A stream of server-sent events.",
		};
	}

	if (def.operation) {
		responses[202] = {
			body: operationSchema(def.operation),
			description:
				"Accepted. Read the operation at the address in the Location header.",
		};
	}

	if (!approval) {
		return responses;
	}

	const own = responses[202];
	const body = own?.body;
	const text = approval.def.description ?? "Waiting for a person's approval.";

	if (body && isBinary(body)) {
		throw new Error(
			"Expected the 202 response of an endpoint that agents may write to hold JSON, found a file.",
		);
	}

	responses[202] = own
		? {
				...own,
				body: body ? unionSchema([body, approval.def.body]) : approval.def.body,
				description: `${own.description} ${text}`,
			}
		: { body: approval.def.body, description: text };

	return responses;
};

const describeDeprecation = (
	deprecated: EndpointConfig["deprecated"],
): string | undefined =>
	typeof deprecated === "object"
		? `${deprecated.reason} Use ${deprecated.replacement} instead.`
		: deprecated;

const describeEndpoint = (
	{ def }: Endpoint,
	name: string,
	inherited: Inherited,
): EndpointDetails => {
	const { conventions } = inherited;
	const scopes = [...new Set([...inherited.scopes, ...(def.scopes ?? [])])];

	if (def.access === "public" && scopes.length > 0) {
		throw new Error(
			`Expected the public endpoint "${[...inherited.groupIds, name].join(".")}" to have no scopes, found ${scopes.join(", ")} on its groups.`,
		);
	}

	const approval =
		def.agent.expose && def.agent.effect === "write"
			? inherited.approval
			: undefined;
	const declared = Object.fromEntries(
		Object.entries(def.responses).map(([status, response]) => [
			status,
			response.def,
		]),
	);

	return {
		access: def.access,
		actors: def.actors,
		agent: def.agent,
		approval,
		concurrency: def.concurrency,
		conventions,
		declaredResponse: declared,
		deprecated: describeDeprecation(def.deprecated),
		deprecation:
			typeof def.deprecated === "object" ? def.deprecated : undefined,
		description: def.description,
		error: Object.fromEntries(
			[
				...[...accessErrors(def), ...featureErrors(def)].map((error) =>
					applyCodeCase(error, conventions),
				),
				...[...inherited.errors, ...(def.errors ?? [])].map((error) =>
					applyCodeCase(error.def, conventions),
				),
			].map((error) => [error.code, error]),
		),
		groupIds: inherited.groupIds,
		id: [...inherited.groupIds, name].filter(Boolean).join("."),
		idempotency: def.idempotency,
		method: def.method,
		name,
		operation: def.operation,
		pagination: def.pagination,
		path:
			def.path === "/" && inherited.path
				? inherited.path
				: `${inherited.path}${def.path}`,
		request: def.request?.def ?? {},
		response: addedResponses(def, declared, approval),
		scopes,
		stability: def.stability ?? "stable",
		stream: def.stream,
		summary: def.summary,
	};
};

const listGroup = (
	{ def }: EndpointGroup,
	inherited: Inherited,
	includeId: boolean,
): EndpointDetails[] => {
	const next: Inherited = {
		...inherited,
		errors: [...inherited.errors, ...(def.errors ?? [])],
		groupIds: includeId ? [...inherited.groupIds, def.id] : inherited.groupIds,
		path: `${inherited.path}${def.path}`,
		scopes: [...inherited.scopes, ...(def.scopes ?? [])],
	};

	return [
		...Object.entries(def.endpoints).map(([name, endpoint]) =>
			describeEndpoint(endpoint, name, next),
		),
		...(def.groups ?? []).flatMap((group) => listGroup(group, next, true)),
	];
};

/**
 * Lists every endpoint of a contract or group, with full paths and inherited errors.
 */
export const listEndpoints = (
	source: Contract | EndpointGroup,
): readonly EndpointDetails[] => {
	if (source["~definedBy"] === "defineEndpointGroup") {
		return listGroup(source, ROOT, false);
	}

	const { agentApproval, conventions, groups } = source.def;
	const root = { ...ROOT, approval: agentApproval, conventions };

	return groups.flatMap((group) => listGroup(group, root, true));
};

/**
 * Reads one endpoint at runtime, in the same shape as the `EndpointInfo` type.
 *
 * @param source - An endpoint, or a group or contract with the endpoint's id.
 * @param id - The endpoint's id. Leave it out for a single endpoint.
 * @throws {Error} When the id does not exist.
 */
export const getEndpointInfo = <Source extends EndpointSource>(
	source: Source,
	...[id]: Source extends Endpoint ? [] : [id: EndpointId<Source>]
): EndpointDetails => {
	if (source["~definedBy"] === "defineEndpoint") {
		return describeEndpoint(source, "", ROOT);
	}

	const found = listEndpoints(source).find((endpoint) => endpoint.id === id);

	if (!found) {
		throw new Error(
			`Expected an endpoint id of the contract, found "${String(id)}".`,
		);
	}

	return found;
};

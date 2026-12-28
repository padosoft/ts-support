import type { AgentApproval } from "./agent";
import type { Contract } from "./contract";
import type { Endpoint, EndpointConfig } from "./endpoint";
import type { builtInErrors, ErrorDefinition } from "./error";
import type { EndpointGroup, EndpointGroupConfig } from "./group";

/** Where an endpoint can be looked up. */
export type EndpointSource = Contract | Endpoint | EndpointGroup;

type ErrorsOf<Config extends { readonly errors?: readonly ErrorDefinition[] }> =
	Config["errors"] extends readonly ErrorDefinition[]
		? Config["errors"][number]
		: never;

/** `true` for an API whose built-in codes are written in snake_case. */
type IsSnake<Config> = Config extends {
	readonly conventions: {
		readonly def: { readonly codeCase: "snake_case" };
	};
}
	? true
	: false;

/** The built-in errors a definition brings, as `details.ts` lists them. */
interface SnakeCodes {
	readonly forbidden: "forbidden";
	readonly idempotencyInProgress: "idempotency_in_progress";
	readonly idempotencyKeyMissing: "idempotency_key_missing";
	readonly idempotencyKeyReused: "idempotency_key_reused";
	readonly positionExpired: "position_expired";
	readonly preconditionFailed: "precondition_failed";
	readonly preconditionRequired: "precondition_required";
	readonly unauthorized: "unauthorized";
}

type Cased<Name extends keyof SnakeCodes, Snake> = Snake extends true
	? ErrorDefinition<
			Omit<(typeof builtInErrors)[Name]["def"], "code"> & {
				readonly code: SnakeCodes[Name];
			}
		>
	: (typeof builtInErrors)[Name];

/** The refusals of a caller, by the rule of `access-rules.ts`. */
type AccessNames<Config> = Config extends { readonly access: "public" }
	? Config extends { readonly agent: { readonly expose: true } }
		? never
		: "forbidden"
	: "forbidden" | "unauthorized";

/** The errors that come with a field of the endpoint. */
type FeatureNames<Config> =
	| (Config extends { readonly idempotency: "required" }
			? "idempotencyKeyMissing"
			: never)
	| (Config extends { readonly idempotency: "optional" | "required" }
			? "idempotencyInProgress" | "idempotencyKeyReused"
			: never)
	| (Config extends { readonly concurrency: "if_match" }
			? "preconditionFailed" | "preconditionRequired"
			: never)
	| (Config extends { readonly stream: object } ? "positionExpired" : never);

type AddedErrors<Config, Snake> =
	| AccessNames<Config>
	| FeatureNames<Config> extends infer Name
	? Name extends keyof SnakeCodes
		? Cased<Name, Snake>
		: never
	: never;

type GroupsOf<Config extends EndpointGroupConfig> =
	Config["groups"] extends readonly EndpointGroup[]
		? Config["groups"][number]
		: never;

type ApprovalOf<Config> = Config extends {
	readonly agentApproval: AgentApproval<infer Approval>;
}
	? Approval["body"]
	: never;

type JoinPath<Prefix extends string, Path extends string> = Path extends "/"
	? Prefix
	: `${Prefix}${Path}`;

/** An endpoint together with what it inherits from its groups. */
export interface Resolved<
	Config extends EndpointConfig = EndpointConfig,
	Errors extends ErrorDefinition = ErrorDefinition,
	Path extends string = string,
	Approval = never,
> {
	/** Schema of the approval answer of the API, when it declares one. */
	readonly approval: Approval;
	readonly config: Config;
	readonly errors: Errors;
	readonly path: Path;
}

type IdsInGroup<Group extends EndpointGroup> =
	Group extends EndpointGroup<infer Config>
		? (keyof Config["endpoints"] & string) | IdsInGroups<GroupsOf<Config>>
		: never;

type IdsInGroups<Group extends EndpointGroup> = Group extends EndpointGroup
	? `${Group["def"]["id"]}.${IdsInGroup<Group>}`
	: never;

/** Every endpoint id in a contract (`"auth.login"`) or group (`"login"`). */
export type EndpointId<Source extends EndpointSource> =
	Source extends Contract<infer Config>
		? IdsInGroups<Config["groups"][number]>
		: Source extends EndpointGroup
			? IdsInGroup<Source>
			: never;

type ResolveInGroup<
	Config extends EndpointGroupConfig,
	Id extends string,
	Prefix extends string,
	Errors extends ErrorDefinition,
	Approval,
	Snake,
> = Id extends keyof Config["endpoints"]
	? Resolved<
			Config["endpoints"][Id]["def"],
			| Errors
			| ErrorsOf<Config["endpoints"][Id]["def"]>
			| AddedErrors<Config["endpoints"][Id]["def"], Snake>,
			JoinPath<Prefix, Config["endpoints"][Id]["def"]["path"]>,
			Approval
		>
	: ResolveInGroups<GroupsOf<Config>, Id, Prefix, Errors, Approval, Snake>;

type ResolveInGroups<
	Groups extends EndpointGroup,
	Id extends string,
	Prefix extends string,
	Errors extends ErrorDefinition,
	Approval,
	Snake,
> = Id extends `${infer Head}.${infer Tail}`
	? Extract<
			Groups,
			{ readonly def: { readonly id: Head } }
		> extends EndpointGroup<infer Config>
		? ResolveInGroup<
				Config,
				Tail,
				`${Prefix}${Config["path"]}`,
				Errors | ErrorsOf<Config>,
				Approval,
				Snake
			>
		: never
	: never;

/** Finds an endpoint by id and merges what its groups add. */
export type ResolveEndpoint<Source extends EndpointSource, Id extends string> =
	Source extends Endpoint<infer Config>
		? Resolved<
				Config,
				ErrorsOf<Config> | AddedErrors<Config, false>,
				Config["path"]
			>
		: Source extends EndpointGroup<infer Config>
			? ResolveInGroup<
					Config,
					Id,
					Config["path"],
					ErrorsOf<Config>,
					never,
					false
				>
			: Source extends Contract<infer Config>
				? ResolveInGroups<
						Config["groups"][number],
						Id,
						"",
						never,
						ApprovalOf<Config>,
						IsSnake<Config>
					>
				: never;

import { keepsAgentsOut, needsCaller } from "../access-rules";
import type { EndpointDetails } from "../index";
import { builtInErrors, ContractError } from "../index";

import type { Actor } from "./actor";

/** The security schemes of the API, as `createOpenApiDocument` takes them. */
export type SecuritySchemes = Readonly<
	Record<string, Readonly<Record<string, unknown>>>
>;

// The characters RFC 6750 allows in the values of a challenge, the space apart.
const NOT_IN_SCOPE = /[^\x21\x23-\x5B\x5D-\x7E]/u;
const NOT_IN_REALM = /[^\x20\x21\x23-\x5B\x5D-\x7E]/gu;

/**
 * The start of a `WWW-Authenticate` challenge (RFC 6750), or `undefined` when
 * the API declares no scheme that uses bearer tokens.
 */
export const bearerChallenge = (
	schemes: SecuritySchemes | undefined,
	realm: string,
): string | undefined => {
	const usesBearer = Object.values(schemes ?? {}).some(
		({ scheme, type }) =>
			type === "oauth2" ||
			type === "openIdConnect" ||
			(type === "http" &&
				typeof scheme === "string" &&
				scheme.toLowerCase() === "bearer"),
	);

	// The scheme must be followed by a parameter, so there is always a realm.
	return usesBearer
		? `Bearer realm="${realm.replaceAll(NOT_IN_REALM, "")}"`
		: undefined;
};

const forbid = (detail: string, challenge?: string): never => {
	throw new ContractError(builtInErrors.forbidden, {
		detail,
		...(challenge ? { headers: { "www-authenticate": challenge } } : undefined),
	});
};

export interface AccessArguments {
	readonly actor: Actor | undefined;
	/** From {@link bearerChallenge}. */
	readonly challenge: string | undefined;
	/** Whether the server can tell who is calling, so that it must. */
	readonly knowsCallers: boolean;
	readonly request: Request;
}

/**
 * Refuses a caller that may not use the endpoint.
 *
 * @throws {ContractError} `unauthorized` or `forbidden`.
 */
export const checkAccess = (
	endpoint: EndpointDetails,
	{ actor, challenge, knowsCallers, request }: AccessArguments,
): void => {
	const { actors, scopes } = endpoint;

	if (actor?.type === "agent" && keepsAgentsOut(endpoint)) {
		forbid("Agents may not use this endpoint.");
	}

	if (!needsCaller(endpoint) || !knowsCallers) {
		return;
	}

	if (!actor) {
		// An error is only named when credentials were sent and did not count.
		const sent = /^bearer /iu.test(request.headers.get("authorization") ?? "");

		throw new ContractError(builtInErrors.unauthorized, {
			...(challenge
				? {
						headers: {
							"www-authenticate": sent
								? `${challenge}, error="invalid_token"`
								: challenge,
						},
					}
				: undefined),
		});
	}

	if (actors && !actors.includes(actor.type)) {
		forbid(`A caller of type "${actor.type}" may not use this endpoint.`);
	}

	const missing = scopes.filter((scope) => !actor.scopes?.includes(scope));

	if (missing.length > 0) {
		const named = scopes.filter((scope) => !NOT_IN_SCOPE.test(scope));

		forbid(
			`Missing scopes: ${missing.join(" ")}.`,
			challenge &&
				`${challenge}, error="insufficient_scope", scope="${named.join(" ")}"`,
		);
	}
};

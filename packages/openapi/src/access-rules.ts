// Who is refused, by the definition alone. The server enforces these, and the
// document, the error lists and the types say the same.

import type { ActorType, AgentPolicy } from "./endpoint";

interface Rules {
	readonly access?: "public" | undefined;
	readonly actors?: readonly ActorType[] | undefined;
	readonly agent: AgentPolicy;
}

/** A caller that is an agent is refused, signed in or not. */
export const keepsAgentsOut = ({ agent }: Rules): boolean => !agent.expose;

/** A caller that is not signed in is refused with 401. */
export const needsCaller = ({ access }: Rules): boolean => access !== "public";

/**
 * Some caller can be refused with 403. The policy is asked for every endpoint
 * with sign-in, so each of them can.
 */
export const canForbid = (rules: Rules): boolean =>
	needsCaller(rules) || keepsAgentsOut(rules);

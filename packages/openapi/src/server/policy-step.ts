import { needsCaller } from "../access-rules";
import {
	builtInErrors,
	ContractError,
	fillTemplate,
	validateSchema,
} from "../internal";

import type { Call, Progress } from "./call";
import type { ActionPolicy, Subject } from "./policy";

/** Asks the policy, unless the endpoint is public. Returns the 202 answer when the action has to wait. */
export const decide = async <Context>(
	{ actor, context, endpoint, input }: Call<Context>,
	subject: Subject | undefined,
	progress: Progress,
	policy: ActionPolicy<Context> | undefined,
): Promise<Response | undefined> => {
	if (!(policy && needsCaller(endpoint))) {
		return undefined;
	}

	const { agent } = endpoint;
	const template =
		agent.expose && agent.effect !== "read" ? agent.describe : undefined;
	const decision = await policy.decide({
		actor,
		context,
		description:
			template === undefined ? undefined : fillTemplate(template, input),
		endpoint,
		input,
		subject,
	});

	if (decision.decision === "allow") {
		return undefined;
	}

	if (decision.decision === "deny") {
		throw new ContractError(builtInErrors.forbidden, {
			detail: decision.detail,
		});
	}

	progress.phase = "answered";

	if (!endpoint.approval) {
		throw new Error(
			`Expected "${endpoint.id}" to accept approvals: the API needs agentApproval and the endpoint agent effect "write".`,
		);
	}

	// Checked for policies written without the types.
	if (!decision.location) {
		throw new Error(
			`Expected the policy to say where the proposal for "${endpoint.id}" can be read, as \`location\`.`,
		);
	}

	const result = await validateSchema(
		endpoint.approval.def.body,
		decision.proposal,
	);

	if (result.issues) {
		throw new Error(
			`The proposal for "${endpoint.id}" does not match agentApproval: ${JSON.stringify(result.issues)}`,
		);
	}

	return Response.json(result.value, {
		headers: { location: decision.location },
		status: 202,
	});
};

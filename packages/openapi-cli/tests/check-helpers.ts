import {
	type Contract,
	type ConventionsConfig,
	defineApi,
	defineConventions,
	defineEndpoint,
	defineEndpointGroup,
	defineExample,
	defineRequest,
	defineResponse,
	type EndpointConfig,
} from "@padosoft/openapi";
import { z } from "zod";

import {
	type ContractToolConfig,
	checkContract,
	type Finding,
} from "../src/index";

/** A definition with nothing wrong, changed by the given fields. */
export const endpoint = (changes: Record<string, unknown> = {}) => {
	const config = {
		agent: { expose: false },
		description: "Returns it.",
		method: "GET",
		path: "/",
		responses: { 204: defineResponse({ description: "Done." }) },
		scopes: ["a:read"],
		summary: "Get it",
		...changes,
	};
	// SAFETY: built without the compile-time checks, to hold mistakes on purpose.
	return defineEndpoint(config as unknown as EndpointConfig);
};

/** An API of one group with these endpoints. */
export const api = (
	endpoints: Record<string, ReturnType<typeof endpoint>>,
	conventions: ConventionsConfig | null = { scopes: "required" },
	groupPath: `/${string}` = "/things",
): Contract =>
	defineApi({
		...(conventions
			? { conventions: defineConventions(conventions) }
			: undefined),
		description: "x",
		groups: [
			defineEndpointGroup({
				description: "x",
				endpoints,
				id: "things",
				path: groupPath,
				title: "x",
			}),
		],
		scopes: { "a:read": "Read" },
		title: "x",
		version: "1.0.0",
	});

/** The codes of the findings. */
export const codesOf = (findings: readonly Finding[]): string[] =>
	findings.map(({ code }) => code);

/** The codes that the contract rules report. */
export const check = async (
	contract: Contract,
	extra: Partial<ContractToolConfig> = {},
): Promise<string[]> => codesOf(await checkContract({ contract, ...extra }));

/** The codes for one endpoint with these changes. */
export const one = (
	changes: Record<string, unknown>,
	extra: Partial<ContractToolConfig> = {},
): Promise<string[]> => check(api({ get: endpoint(changes) }), extra);

/** A request with this body. */
export const body = (schema: z.ZodType) => ({
	method: "POST",
	request: defineRequest({ body: schema }),
});

/** An answer with this body, and an example when a value is given. */
export const answer = (schema: z.ZodType, value?: unknown) => ({
	responses: {
		200: defineResponse({
			body: schema,
			description: "It.",
			...(value === undefined
				? undefined
				: { examples: [defineExample(z.any(), { name: "One", value })] }),
		}),
	},
});

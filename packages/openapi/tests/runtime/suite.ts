import { z } from "zod";
import { ApiError, ContractClient } from "../../src/client/index";
import {
	defineApi,
	defineEndpoint,
	defineEndpointGroup,
	defineError,
	defineRequest,
	defineResponse,
} from "../../src/index";
import { createImplementer, implement } from "../../src/server/index";

const notFound = defineError({
	code: "notFound",
	description: "Missing.",
	resolution: "Use another id.",
	status: 404,
});

const contract = defineApi({
	description: "Runtime check.",
	groups: [
		defineEndpointGroup({
			description: "Things.",
			endpoints: {
				save: defineEndpoint({
					agent: { expose: false },
					description: "Saves a thing.",
					errors: [notFound],
					method: "PUT",
					path: "/{id}",
					request: defineRequest({
						body: z.object({ name: z.string().min(1) }),
						params: z.object({ id: z.string() }),
					}),
					responses: {
						200: defineResponse({
							body: z.object({ id: z.string(), name: z.string() }),
							description: "Saved.",
						}),
					},
					summary: "Save a thing",
				}),
			},
			id: "things",
			path: "/things",
			title: "Things",
		}),
	],
	title: "Runtime check",
	version: "1",
});

const save = createImplementer<object>()(contract).handler(
	"things.save",
	({ fail, input, reply }) =>
		input.params.id === "none"
			? fail("notFound")
			: reply(200, { id: input.params.id, name: input.body.name }),
);

/** Server and client together, without a network. Used by every runtime. */
export const runSuite = async (): Promise<readonly string[]> => {
	const server = implement(contract, [save], {
		// Nothing but this process reaches it.
		allowAnyCaller: true,
		createContext: () => ({}),
		onError: (error) => {
			throw error;
		},
	});
	const client = new ContractClient({
		baseUrl: "http://check.test",
		fetch: async (request) => await server.fetch(request),
	});
	const call = (id: string, name: string) =>
		client.call<typeof contract, "things.save">(
			{
				body: "json",
				id: "things.save",
				method: "PUT",
				path: "/things/{id}",
				responses: { 200: "json" },
			},
			{ body: { name }, params: { id } },
		);
	const codeOf = async (id: string, name: string): Promise<string> => {
		const { error } = await call(id, name).safe();
		return error instanceof ApiError ? error.problem.code : "none";
	};
	const saved = await call("à/b", "café");
	return [
		`${saved.id} ${saved.name}`,
		await codeOf("none", "x"),
		await codeOf("a", ""),
	];
};

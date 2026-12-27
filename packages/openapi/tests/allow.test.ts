import { expect, expectTypeOf, test } from "bun:test";

import {
	type AllowRule,
	type ContractConfig,
	defineApi,
	defineEndpoint,
	defineEndpointGroup,
	type EndpointConfig,
	type EndpointGroupConfig,
} from "../src/index";

const rule = { code: "missing_example", reason: "The body is binary." };
const endpoint = {
	agent: { expose: false },
	description: "x",
	method: "GET",
	path: "/",
	responses: {},
	summary: "x",
} as const;

test("definitions can say what `openapi check` should accept", () => {
	const get = defineEndpoint({
		...endpoint,
		allow: [rule],
		serverRules: ["/body/title"],
	});
	const group = defineEndpointGroup({
		allow: [rule],
		description: "x",
		endpoints: { get },
		id: "books",
		path: "/books",
		title: "x",
	});
	const api = defineApi({
		allow: [rule],
		description: "x",
		groups: [group],
		title: "x",
		version: "1",
	});

	for (const { def } of [get, group, api]) {
		expect(def.allow).toEqual([rule]);
	}

	type Allow = readonly AllowRule[] | undefined;
	expectTypeOf<EndpointConfig["allow"]>().toEqualTypeOf<Allow>();
	expectTypeOf<EndpointGroupConfig["allow"]>().toEqualTypeOf<Allow>();
	expectTypeOf<ContractConfig["allow"]>().toEqualTypeOf<Allow>();
	expectTypeOf<EndpointConfig["serverRules"]>().toEqualTypeOf<
		readonly string[] | undefined
	>();
});

test("an allow rule needs a reason", () => {
	defineEndpoint({
		...endpoint,
		// @ts-expect-error `reason` is missing
		allow: [{ code: "missing_example" }],
	});
});

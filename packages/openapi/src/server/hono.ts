import type { Env, Hono } from "hono";
import { comparePaths } from "../internal";

import type { ContractServer } from "./options";

/**
 * Registers every endpoint on a Hono app, so Hono routes them and its
 * middleware applies. The rest of the app stays free to use other paths.
 *
 * @example
 * mountOnHono(app, server);
 */
export const mountOnHono = <AppEnv extends Env>(
	app: Hono<AppEnv>,
	server: ContractServer<AppEnv["Bindings"]>,
): void => {
	// Hono matches in the order of registration.
	const endpoints = [...server.endpoints].toSorted((left, right) =>
		comparePaths(left.path, right.path),
	);

	for (const endpoint of endpoints) {
		const path = `${server.basePath}${endpoint.path.replaceAll(/\{(\w+)\}/gu, ":$1")}`;
		app.on(endpoint.method, path, async (context) =>
			server.handle(
				endpoint,
				context.req.raw,
				context.req.param(),
				context.env,
			),
		);
	}

	// What Hono matched to no endpoint is not matched a second time: a guard of
	// the application on a route would not have seen it.
	app.all(`${server.basePath}/*`, (context) =>
		server.unmatched(context.req.raw),
	);
};

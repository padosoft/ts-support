import type { Contract } from "./contract";
import { listEndpoints } from "./details";
import type { EndpointGroup } from "./group";

/** Group ids name endpoints and the client, so no two places may claim one. */
const checkGroups = (
	groups: readonly EndpointGroup[],
	seen: Map<string, string>,
	ids: string,
	path: string,
): void => {
	for (const { def } of groups) {
		const id = `${ids}${def.id}`;
		const at = `${path}${def.path}`;
		const other = seen.get(id);

		if (other !== undefined) {
			throw new Error(
				`Expected one group or endpoint with each id, found the group id "${id}" at ${other} and at ${at}.`,
			);
		}

		seen.set(id, at);

		for (const name of Object.keys(def.endpoints)) {
			seen.set(`${id}.${name}`, `${at} (endpoint "${name}")`);
		}

		checkGroups(def.groups ?? [], seen, `${id}.`, at);
	}
};

/**
 * Refuses a contract in which two groups or endpoints share an id, or two
 * endpoints a path. OpenAPI cannot describe either, and one would hide the other.
 *
 * @throws {Error} Naming both places.
 */
export const checkUnique = (contract: Contract): void => {
	checkGroups(contract.def.groups, new Map(), "", "");
	// By the path with its parameter names left out, which is what a router sees.
	const paths = new Map<
		string,
		{ path: string; methods: Map<string, string> }
	>();

	for (const { id, method, path } of listEndpoints(contract)) {
		const shape = path.replaceAll(/\{\w+\}/gu, "{}");
		const known = paths.get(shape) ?? { methods: new Map(), path };
		const [first] = known.methods.values();

		if (known.path !== path) {
			throw new Error(
				`Expected one name for each parameter of a path, found "${first}" at ${known.path} and "${id}" at ${path}.`,
			);
		}

		const same = known.methods.get(method);

		if (same !== undefined) {
			throw new Error(
				`Expected one endpoint for ${method} ${path}, found "${same}" and "${id}".`,
			);
		}

		known.methods.set(method, id);
		paths.set(shape, known);
	}
};

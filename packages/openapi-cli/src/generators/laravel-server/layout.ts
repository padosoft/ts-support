import { comparePaths } from "@padosoft/openapi/internal";
import type { ApiModel, ModelEndpoint } from "@padosoft/openapi/model";

import type { Report } from "./classes";
import {
	camel,
	createNameSet,
	identifier,
	isReserved,
	singular,
	snake,
	studly,
	words,
} from "./names";
import type { LaravelServerOptions, LaravelSubject } from "./options";
import { findSubject } from "./subjects";

/** A custom rule of the input that the handler checks with a method. */
export interface Rule {
	readonly method: string;
	readonly name: string;
	readonly pointer: string;
}

/** An endpoint with its place in the output. */
export interface PlacedEndpoint {
	readonly endpoint: ModelEndpoint;
	/** Folders of its groups, outermost first. */
	readonly folders: readonly string[];
	readonly isPublic: boolean;
	/** PHP name of the endpoint: its folder and the start of its class names. */
	readonly name: string;
	readonly rules: readonly Rule[];
	readonly subject: LaravelSubject | undefined;
}

/** Folders of the output that a group cannot take. */
const TAKEN_BY_OUTPUT = new Set(["events", "routes", "schemas"]);

/** The part of the path that every endpoint of a group starts with. */
const sharedSegments = (endpoints: readonly ModelEndpoint[]): number => {
	const [first, ...others] = endpoints.map(({ path }) =>
		path.split("/").filter(Boolean),
	);
	let length = 0;
	while (
		first?.[length] !== undefined &&
		!first[length]?.startsWith("{") &&
		others.every((segments) => segments[length] === first[length])
	) {
		length += 1;
	}
	return length;
};

/**
 * The PHP name of an endpoint. A name of several words is kept: `getStatus` is
 * `GetStatus`. One word gets the noun of its group, so `edit` of `books` is
 * `EditBook`: singular when the endpoint has a path parameter or creates a
 * record, plural otherwise, as in `ListBooks`.
 */
const endpointName = (
	{ groupIds, method, name, path }: ModelEndpoint,
	shared: number,
): string => {
	if (words(name).length > 1) {
		return studly(name);
	}
	const noun = words(groupIds.at(-1) ?? "");
	const last = noun.at(-1) ?? "";
	const one =
		path.includes("{") ||
		(method === "POST" && path.split("/").filter(Boolean).length === shared);
	return `${studly(name)}${studly([...noun.slice(0, -1), one ? singular(last) : last].join(" "))}`;
};

const ruleOf = (
	pointer: string,
	custom: string | undefined,
): Omit<Rule, "pointer"> =>
	custom
		? { method: identifier(camel(custom), "checkRule"), name: custom }
		: { method: `check${studly(pointer)}`, name: snake(pointer) };

const rulesOf = (
	{ id, serverRules = [] }: ModelEndpoint,
	{ ruleNames }: LaravelServerOptions,
	report: Report,
): readonly Rule[] => {
	const methods = createNameSet(["handle"]);
	return serverRules.map((pointer) => {
		const { method, name } = ruleOf(pointer, ruleNames?.[id]?.[pointer]);
		if (methods.has(method)) {
			report(
				"name_clash",
				`Two server rules of ${id} become the method ${method} in PHP.`,
				"Give the rules other names in `ruleNames`.",
				{ endpoint: id },
			);
		}
		return { method: methods.take(method), name, pointer };
	});
};

/** Gives every endpoint its folder, names and record, in the order of the model. */
export const placeEndpoints = (
	model: ApiModel,
	options: LaravelServerOptions,
	report: Report,
): readonly PlacedEndpoint[] => {
	const folders = new Map<string, string>();
	const taken = new Map<string, ReturnType<typeof createNameSet>>();
	const namesIn = (parent: string): ReturnType<typeof createNameSet> => {
		const found = taken.get(parent) ?? createNameSet(["Errors"]);
		taken.set(parent, found);
		return found;
	};
	const folderOf = (ids: readonly string[]): readonly string[] =>
		ids.map((id, index) => {
			const key = ids.slice(0, index + 1).join(".");
			const known = folders.get(key);
			if (known !== undefined) {
				return known;
			}
			let wanted = identifier(studly(id), "Group");
			if (TAKEN_BY_OUTPUT.has(wanted.toLowerCase()) || isReserved(wanted)) {
				report(
					"reserved_name",
					`A group cannot be called "${id}" in PHP: the name is taken.`,
					"Give the group another id.",
				);
				wanted = `${wanted}Group`;
			}
			const parent = ids.slice(0, index).join(".");
			const name = namesIn(parent).take(wanted);
			if (name !== wanted) {
				report(
					"name_clash",
					`The group "${key}" has the same PHP name as another one.`,
					"Give the group another id.",
				);
			}
			folders.set(key, name);
			return name;
		});

	// Folders of groups come first, so that an endpoint is the one that is renamed.
	for (const { groupIds } of model.endpoints) {
		folderOf(groupIds);
	}
	const shared = new Map<string, number>();
	for (const { groupIds } of model.endpoints) {
		const key = groupIds.join(".");
		if (!shared.has(key)) {
			shared.set(
				key,
				sharedSegments(
					model.endpoints.filter((other) => other.groupIds.join(".") === key),
				),
			);
		}
	}

	return model.endpoints.map((endpoint) => {
		const { groupIds, id, path } = endpoint;
		const key = groupIds.join(".");
		let wanted =
			options.classNames?.[id] ??
			identifier(endpointName(endpoint, shared.get(key) ?? 0), "Endpoint");
		if (isReserved(wanted) || wanted.toLowerCase() === "errors") {
			report(
				"reserved_name",
				`The endpoint ${id} cannot be called ${wanted} in PHP.`,
				"Name it in `classNames`.",
				{ endpoint: id },
			);
			wanted = `${wanted}Action`;
		}
		const name = namesIn(key).take(wanted);
		if (name !== wanted) {
			report(
				"name_clash",
				`The endpoint ${id} and another one are both called ${wanted} in PHP.`,
				"Name one of them in `classNames`.",
				{ endpoint: id },
			);
		}
		const isPublic = endpoint.access === "public";
		const chosen = options.subjects?.[id];
		return {
			endpoint,
			folders: folderOf(groupIds),
			isPublic,
			name,
			rules: rulesOf(endpoint, options, report),
			subject:
				isPublic || chosen === false
					? undefined
					: (chosen ?? findSubject(path)),
		};
	});
};

/** In the order a router must try them: fixed text before parameters. */
export const inRouteOrder = (
	endpoints: readonly PlacedEndpoint[],
): readonly PlacedEndpoint[] =>
	endpoints.toSorted((left, right) =>
		comparePaths(left.endpoint.path, right.endpoint.path),
	);

import type { EndpointDetails } from "../internal";
import { comparePaths } from "../internal";

interface Route {
	readonly endpoint: EndpointDetails;
	readonly segments: readonly string[];
}

export type RouteMatch =
	| { readonly allow: readonly string[]; readonly endpoint?: undefined }
	| {
			readonly endpoint: EndpointDetails;
			readonly params: Readonly<Record<string, string>>;
	  };

const split = (path: string): string[] => path.split("/").filter(Boolean);

/**
 * The segments of the path of a request, matched exactly: `undefined` when one
 * is empty, as in `//notes`, `/notes//1` or `/notes/`. A router in front of
 * this one, such as an application's guard, does not read those as `/notes/1`.
 */
const segmentsOf = (path: string): string[] | undefined => {
	if (path === "" || path === "/") {
		return [];
	}

	const segments = path.slice(1).split("/");

	return segments.includes("") ? undefined : segments;
};

const isParam = (segment: string): boolean => segment.startsWith("{");

const safeDecode = (value: string): string => {
	try {
		return decodeURIComponent(value);
	} catch {
		return value;
	}
};

const matchSegments = (
	segments: readonly string[],
	path: readonly string[],
): Record<string, string> | undefined => {
	const params: Record<string, string> = {};

	for (const [index, segment] of segments.entries()) {
		const value = path[index] ?? "";

		if (isParam(segment)) {
			params[segment.slice(1, -1)] = safeDecode(value);
		} else if (segment !== value) {
			return undefined;
		}
	}

	return params;
};

/**
 * Builds a function that finds the endpoint for a method and path. `HEAD` finds
 * what `GET` finds.
 */
export const createRouter = (endpoints: readonly EndpointDetails[]) => {
	const byLength = new Map<number, Route[]>();

	for (const endpoint of endpoints) {
		const segments = split(endpoint.path);
		const routes = byLength.get(segments.length) ?? [];
		routes.push({ endpoint, segments });
		byLength.set(segments.length, routes);
	}

	for (const routes of byLength.values()) {
		routes.sort((left, right) =>
			comparePaths(left.endpoint.path, right.endpoint.path),
		);
	}

	return (method: string, path: string): RouteMatch => {
		const segments = segmentsOf(path);
		const wanted = method === "HEAD" ? "GET" : method;
		const allow = new Set<string>();

		for (const route of segments ? (byLength.get(segments.length) ?? []) : []) {
			const params = segments && matchSegments(route.segments, segments);

			if (params && route.endpoint.method === wanted) {
				return { endpoint: route.endpoint, params };
			}

			if (params) {
				allow.add(route.endpoint.method);

				if (route.endpoint.method === "GET" && !route.endpoint.stream) {
					allow.add("HEAD");
				}
			}
		}

		return { allow: [...allow] };
	};
};

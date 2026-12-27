import type {
	ApiModel,
	ModelEndpoint,
	ModelGroup,
} from "@padosoft/openapi/model";

/** A group with its endpoints and inner groups, ready to be written. */
export interface GroupNode {
	readonly children: readonly GroupNode[];
	readonly description: string;
	readonly endpoints: readonly ModelEndpoint[];
	readonly ids: readonly string[];
	readonly title: string;
}

/** Arranges the endpoints of a model by group. */
export const buildGroupTree = ({
	endpoints,
	groups,
}: ApiModel): readonly GroupNode[] => {
	const build = ({
		description,
		groups: inner,
		ids,
		title,
	}: ModelGroup): GroupNode => ({
		children: inner.map(build),
		description,
		endpoints: endpoints.filter(
			({ groupIds }) => groupIds.join(".") === ids.join("."),
		),
		ids,
		title,
	});
	return groups.map(build);
};

/** Lists a tree of groups, parents first. */
export const flattenGroups = (
	groups: readonly GroupNode[],
): readonly GroupNode[] =>
	groups.flatMap((group) => [group, ...flattenGroups(group.children)]);

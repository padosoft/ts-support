import type { ApiModel } from "@padosoft/openapi/model";

import { compareText } from "../../json";
import { type BuiltEndpoint, classOf, PACKAGE } from "./context";
import { inRouteOrder, type PlacedEndpoint } from "./layout";
import { kebab } from "./names";
import { createImports, PHP_HEADER, phpClass, phpString } from "./php";

/** A name below the root namespace, imported by its first folder. */
const relative = (root: string, name: string): string =>
	name.slice(root.length + 1);

/** The endpoints of each outermost group, in the order a router must try them. */
const byGroup = (
	endpoints: readonly BuiltEndpoint[],
): ReadonlyMap<string, readonly BuiltEndpoint[]> => {
	const groups = new Map<string, BuiltEndpoint[]>();
	for (const built of endpoints) {
		const group = built.placed.folders[0] ?? "";
		groups.set(group, [...(groups.get(group) ?? []), built]);
	}
	const sorted = [...groups].map(([group, found]) => {
		const byPlaced = new Map<PlacedEndpoint, BuiltEndpoint>(
			found.map((built) => [built.placed, built]),
		);
		return [
			group,
			inRouteOrder(found.map(({ placed }) => placed)).flatMap((placed) => {
				const built = byPlaced.get(placed);
				return built ? [built] : [];
			}),
		] as const;
	});
	return new Map(sorted);
};

/** The class that describes the whole API. */
export const writeApi = (
	root: string,
	name: string,
	model: ApiModel,
	schemaBase: string,
	endpoints: readonly BuiltEndpoint[],
): string => {
	const { conventions, info } = model;
	const imports = createImports(root, name);
	const contract = imports.use(`${PACKAGE}\\Definition\\ApiDefinition`);
	const result = imports.use(`${PACKAGE}\\Definition\\Api`);
	const given = conventions?.errorTypeBase;
	const errorTypeBase =
		given === undefined
			? "urn:problem:"
			: /[/#:]$/u.test(given)
				? given
				: `${given}/`;
	// A group folder with the name of an import would be read as that import.
	const imported = new Set(["api", "apidefinition", "casestyle"]);
	const classes = [...byGroup(endpoints).values()]
		.flat()
		.map((built) => {
			const full = classOf(built, "Endpoint");
			const short = relative(root, full);
			const [first = ""] = short.split("\\");
			const written = imported.has(first.toLowerCase()) ? `\\${full}` : short;
			return `                ${written}::class,\n`;
		})
		.join("");
	const cases = (["codeCase", "fieldCase"] as const)
		.filter((key) => conventions?.[key] !== "snake_case")
		.map(
			(key) =>
				`            ${key}: ${imports.use(`${PACKAGE}\\Definition\\CaseStyle`)}::Camel,\n`,
		)
		.join("");
	return phpClass(
		root,
		imports,
		`final class ${name} implements ${contract}
{
    public static function define(): ${result}
    {
        return new ${result}(
            title: ${phpString(info.title)},
            version: ${phpString(info.version)},
            modelVersion: ${Math.trunc(model.modelVersion)},
            errorTypeBase: ${phpString(errorTypeBase)},
            schemaBase: ${phpString(schemaBase)},
            schemaDirectory: __DIR__.'/json-schemas',
            endpoints: [
${classes}            ],
${cases}        );
    }
}
`,
	);
};

/** One route file for each outermost group, by path. */
export const writeRoutes = (
	root: string,
	endpoints: readonly BuiltEndpoint[],
): readonly (readonly [string, string])[] =>
	[...byGroup(endpoints)].map(([group, found]) => {
		const imports = createImports("");
		const routes = imports.use(`${PACKAGE}\\Routing\\ApiRoutes`);
		const folder = imports.use(`${root}\\${group}`);
		const lines = found
			.map((built) => {
				const inside = relative(
					`${root}\\${group}`,
					classOf(built, "Endpoint"),
				);
				return `${routes}::add(${folder}\\${inside}::class);\n`;
			})
			.join("");
		return [
			`routes/${kebab(group)}.php`,
			`<?php

declare(strict_types=1);

${PHP_HEADER}

${imports.render()}
// Fixed paths come before paths with parameters.
${lines}`,
		];
	});

/** `manifest.json`: every other generated file. */
export const writeManifest = (
	modelVersion: number,
	files: readonly string[],
): string =>
	`${JSON.stringify({ modelVersion, files: files.toSorted(compareText) }, null, 4)}\n`;

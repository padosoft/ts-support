import { isRecord, type JsonRecord, toRecord } from "../../json";
import { isScalarSchema, mapSchema, normalizeSchema } from "./json-schema";
import { identifier, isReserved, studly } from "./names";

/** A schema that several places can use. */
export interface SharedSchema {
	/** Name of its data class and of its JSON Schema file. */
	readonly name: string;
	readonly schema: JsonRecord;
}

/** The schemas of an API that have names, over all requests and answers. */
export interface Registry {
	/**
	 * Takes in one JSON Schema of the model. The result has no `$defs`: shared
	 * schemas are referred to by file name, and named scalars are written in place.
	 */
	readonly add: (
		schema: unknown,
		direction: "input" | "output",
		owner: string,
	) => JsonRecord;
	readonly get: (file: string) => SharedSchema | undefined;
	/** The name a definition gave a scalar written in place. */
	readonly nameOf: (schema: JsonRecord) => string | undefined;
}

const LOCAL = "#/$defs/";

interface Definition {
	readonly body: JsonRecord;
	readonly inline: boolean;
}

export const createRegistry = (
	report: (code: string, message: string, fix: string) => void,
): Registry => {
	const shared = new Map<
		string,
		SharedSchema & { readonly source: string; readonly text: string }
	>();
	const scalarNames = new WeakMap<JsonRecord, string>();

	const rewrite = (
		schema: JsonRecord,
		definitions: ReadonlyMap<string, Definition>,
		names: ReadonlyMap<string, string>,
		depth = 0,
	): JsonRecord =>
		toRecord(
			mapSchema(schema, (node) => {
				const { $defs: _definitions, $ref: reference, ...rest } = node;
				if (typeof reference !== "string") {
					return _definitions === undefined ? node : rest;
				}
				const key = reference.slice(LOCAL.length);
				const found = definitions.get(key);
				if (!(reference.startsWith(LOCAL) && found)) {
					report(
						"unsupported_by_php",
						`The reference "${reference}" does not name a definition.`,
						"Give the schema a name with `.meta({ id })` and use it directly.",
					);
					return rest;
				}
				const name = names.get(key) ?? key;
				if (!found.inline || depth > 8) {
					return { $ref: `${name}.json`, ...rest };
				}
				const copy = {
					...rewrite(found.body, definitions, names, depth + 1),
					...rest,
				};
				scalarNames.set(copy, name);
				return copy;
			}),
		);

	return {
		add: (schema, direction, owner) => {
			const root = normalizeSchema(schema);
			const definitions = new Map<string, Definition>(
				Object.entries(toRecord(root["$defs"])).map(([key, value]) => {
					const body = isRecord(value) ? value : {};
					return [key, { body, inline: isScalarSchema(body) }];
				}),
			);
			const bases = new Map(
				[...definitions.keys()].map((key) => {
					const name = key.startsWith("__")
						? `${owner}Node`
						: identifier(studly(key), "Schema");
					return [key, isReserved(name) ? `${name}Type` : name];
				}),
			);
			const names = new Map(bases);
			const textOf = (key: string): string =>
				JSON.stringify(
					rewrite(definitions.get(key)?.body ?? {}, definitions, names),
				);
			/** Another definition that has the name already, under any case. */
			const rival = (key: string, name: string): string | undefined => {
				const lower = name.toLowerCase();
				const known = shared.get(lower);
				return known && known.source !== key
					? known.source
					: [...names].find(
							([other, taken]) =>
								other !== key && taken.toLowerCase() === lower,
						)?.[0];
			};
			const clashes = (key: string, name: string): boolean => {
				const known = shared.get(name.toLowerCase());
				// The same definition may differ between a request and an answer.
				return known?.source === key
					? known.text !== textOf(key)
					: rival(key, name) !== undefined;
			};
			// A new name changes the text of what refers to it, so repeat until stable.
			const attempts = new Map<string, number>();
			let changed = true;
			for (let round = 0; changed && round < 50; round += 1) {
				changed = false;
				for (const [key, name] of names) {
					if (!clashes(key, name)) {
						continue;
					}
					const attempt = (attempts.get(key) ?? 0) + 1;
					attempts.set(key, attempt);
					const suffix = direction === "input" ? "Input" : "Output";
					const next = `${bases.get(key)}${suffix}${attempt > 1 ? attempt : ""}`;
					names.set(key, next);
					changed = true;
					const other = rival(key, name);
					if (other !== undefined) {
						report(
							"name_clash",
							`The schemas "${other}" and "${key}" both become ${name} in PHP.`,
							"Give one of the two schemas another `id`.",
						);
					}
				}
			}
			for (const [key, name] of names) {
				const text = textOf(key);
				shared.set(name.toLowerCase(), {
					name,
					schema: rewrite(definitions.get(key)?.body ?? {}, definitions, names),
					source: key,
					text,
				});
			}
			return rewrite(root, definitions, names);
		},
		get: (file) => shared.get(file.replace(/\.json$/u, "").toLowerCase()),
		nameOf: (schema) => scalarNames.get(schema),
	};
};

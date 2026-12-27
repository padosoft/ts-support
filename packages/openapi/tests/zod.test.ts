import { expect, test } from "bun:test";
import path from "node:path";
import { z } from "zod";

import {
	day,
	digest,
	findOpaqueRules,
	id,
	locale,
	money,
	openEnum,
	timestamp,
	untrustedText,
	zodAdapter,
} from "../src/validation/zod";

test("finds the rules JSON Schema cannot say", () => {
	const schema = z.object({
		a: z.string().refine(Boolean),
		b: z.array(z.string().superRefine(() => {})),
		c: z.string().transform((text) => text.length),
		d: z.custom<string>(),
		e: z.string().trim().optional(),
		f: z.preprocess((value) => value, z.string()),
		g: z.email().min(2),
	});
	expect(findOpaqueRules(schema)).toEqual([
		{ kind: "refine", pointer: "/a" },
		{ kind: "superRefine", pointer: "/b/*" },
		{ kind: "transform", pointer: "/c" },
		{ kind: "custom", pointer: "/d" },
		{ kind: "transform", pointer: "/e" },
		{ kind: "transform", pointer: "/f" },
	]);
	expect(
		findOpaqueRules(z.stringFormat("odd", (text) => text.length % 2 === 1)),
	).toEqual([{ kind: "custom", pointer: "" }]);
});

test("a schema that contains itself is read once", () => {
	const tree: z.ZodType = z.lazy(() =>
		z.object({ children: z.array(tree), name: z.string().refine(Boolean) }),
	);
	expect(findOpaqueRules(tree)).toEqual([{ kind: "refine", pointer: "/name" }]);
});

test("the ready schemas accept what they name and no rule is opaque", () => {
	const cases: [z.ZodType, unknown, unknown][] = [
		[id("sto"), "sto_01k6", "usr_01k6"],
		[timestamp(), "2026-03-16T09:30:00+01:00", "2026-03-16 09:30"],
		[day(), "2026-03-16", "2026-02-30"],
		[
			money(),
			{ amount: "0.42", currency: "EUR" },
			{ amount: 1, currency: "e" },
		],
		[locale(), "en-GB", "english language"],
		[digest(), `sha-256=:${"a".repeat(43)}=:`, "sha-256=abc"],
		[untrustedText(), "hello", 1],
		[openEnum(["draft", "live"]), "a-new-value", 1],
	];
	for (const [schema, valid, invalid] of cases) {
		expect(schema.safeParse(valid).success).toBe(true);
		expect(schema.safeParse(invalid).success).toBe(false);
		expect(findOpaqueRules(schema)).toEqual([]);
	}
	expect(
		zodAdapter.toJsonSchema(openEnum(["draft", "live"]), "output"),
	).toMatchObject({ type: "string", "x-open-enum": ["draft", "live"] });
	expect(() => id("Bad_")).toThrow();
});

test("the core imports only @standard-schema/spec", async () => {
	const seen = new Set<string>();
	const imports = new Set<string>();
	const transpiler = new Bun.Transpiler({ loader: "ts" });
	const visit = async (file: string): Promise<void> => {
		if (seen.has(file)) {
			return;
		}
		seen.add(file);
		for (const found of transpiler.scanImports(await Bun.file(file).text())) {
			if (found.path.startsWith(".")) {
				await visit(Bun.resolveSync(found.path, path.dirname(file)));
			} else {
				imports.add(found.path);
			}
		}
	};
	await visit(path.join(import.meta.dir, "../src/index.ts"));
	// Type imports are erased, so only what runs is listed.
	expect(
		[...imports].filter((name) => name !== "@standard-schema/spec"),
	).toEqual([]);
});

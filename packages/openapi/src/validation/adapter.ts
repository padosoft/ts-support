import type { AnySchema, JsonSchema, SchemaDirection } from "../index";

/** A rule that JSON Schema cannot express, so only the library that wrote it can check it. */
export interface OpaqueRule {
	readonly kind: "custom" | "refine" | "superRefine" | "transform";
	/** JSON Pointer to the value the rule is on. `*` stands for any item or key. */
	readonly pointer: string;
}

/** Adds to Standard Schema what the standard cannot tell about one library. */
export interface SchemaAdapter {
	/** Value of `schema["~standard"].vendor`. */
	readonly vendor: string;
	/** Rules that JSON Schema cannot express, such as custom functions. */
	readonly findOpaqueRules: (schema: AnySchema) => readonly OpaqueRule[];
	readonly toJsonSchema: (
		schema: AnySchema,
		direction: SchemaDirection,
	) => JsonSchema;
}

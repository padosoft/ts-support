import type { AnySchema, SchemaDirection } from "../internal";
import { toJsonSchema } from "../internal";

import type { SchemaAdapter } from "./adapter";
import { findOpaqueRules } from "./opaque-rules";

export type { OpaqueRule, SchemaAdapter } from "./adapter";
export { findOpaqueRules } from "./opaque-rules";
export {
	day,
	digest,
	id,
	locale,
	money,
	openEnum,
	timestamp,
	untrustedText,
} from "./schemas";

/** The adapter of Zod 4. */
export const zodAdapter: SchemaAdapter = {
	findOpaqueRules,
	toJsonSchema: (schema: AnySchema, direction: SchemaDirection) =>
		toJsonSchema(schema, direction),
	vendor: "zod",
};

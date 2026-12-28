import type { StandardSchemaV1 } from "@standard-schema/spec";

import type { JsonSchema, SchemaDirection } from "./json-schema";
import type { AnySchema } from "./schema";
import { shareDefinitions } from "./share-definitions";

/**
 * A schema the toolkit builds from other schemas. Its JSON Schema is put
 * together from theirs, so it works with any library and its converters.
 */
export interface ComposedSchema<Input = unknown, Output = Input>
	extends StandardSchemaV1<Input, Output> {
	readonly "~compose": (
		direction: SchemaDirection,
		convert: (schema: AnySchema) => JsonSchema,
	) => JsonSchema;
}

export const isComposed = (schema: AnySchema): schema is ComposedSchema =>
	"~compose" in schema;

/** Builds a {@link ComposedSchema}. */
export const composeSchema = <Input, Output = Input>(
	validate: (
		value: unknown,
	) =>
		| Promise<StandardSchemaV1.Result<Output>>
		| StandardSchemaV1.Result<Output>,
	compose: ComposedSchema["~compose"],
): ComposedSchema<Input, Output> => ({
	"~compose": compose,
	"~standard": { validate, vendor: "padosoft-openapi", version: 1 },
});

/** A value that matches the first of several schemas that accepts it. */
export const unionSchema = (schemas: readonly AnySchema[]): ComposedSchema =>
	composeSchema(
		async (value) => {
			let failure: StandardSchemaV1.FailureResult = {
				issues: [{ message: "Expected one of the declared shapes." }],
			};

			for (const [index, schema] of schemas.entries()) {
				// the first schema that accepts the value wins
				const result = await schema["~standard"].validate(value);

				if (!result.issues) {
					return result;
				}

				failure = index === 0 ? result : failure;
			}

			return failure;
		},
		(_direction, convert) => {
			const definitions: JsonSchema = {};
			const anyOf = schemas.map((schema, index) =>
				shareDefinitions(`variant${index + 1}`, convert(schema), definitions),
			);

			return Object.keys(definitions).length > 0
				? { $defs: definitions, anyOf }
				: { anyOf };
		},
	);

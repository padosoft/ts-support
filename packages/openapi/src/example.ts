import { checkKeys } from "./check-keys";
import type { AnySchema, SchemaOutput } from "./schema";

export interface ExampleConfig<Value> {
	readonly description?: string;
	readonly name: string;
	readonly value: Value;
}

/** An example checked against its schema. Made with {@link defineExample}. */
export interface Example<Value = unknown> {
	readonly "~definedBy": "defineExample";
	readonly def: ExampleConfig<Value>;
}

/**
 * Defines an example. The value is checked by the type system here, and against
 * the schema by `openapi check`.
 *
 * @param _schema - The schema the example belongs to; only its type is used.
 * @param config - Name and value of the example.
 */
export const defineExample = <Schema extends AnySchema>(
	_schema: Schema,
	config: ExampleConfig<SchemaOutput<Schema>>,
): Example<SchemaOutput<Schema>> => {
	checkKeys(
		config,
		{ description: true, name: true, value: true },
		"defineExample",
	);

	return { "~definedBy": "defineExample", def: config };
};

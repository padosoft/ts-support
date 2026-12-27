import type { StandardSchemaV1 } from "@standard-schema/spec";

/** Any schema from any library that implements Standard Schema (Zod, Valibot, ArkType, ...). */
export type AnySchema = StandardSchemaV1;

/** The type a caller provides, before parsing. */
export type SchemaInput<Schema extends AnySchema> =
	StandardSchemaV1.InferInput<Schema>;

/** The type obtained after parsing. */
export type SchemaOutput<Schema extends AnySchema> =
	StandardSchemaV1.InferOutput<Schema>;

/** One validation problem, in a form that can be sent over the wire. */
export interface ValidationIssue {
	/** Kind of problem, as the schema library names it. Set only for APIs with conventions. */
	readonly code?: string;
	readonly message: string;
	/** Where the problem is, as a dotted path. Empty for the value itself. */
	readonly path: string;
	/** Where the problem is, as a JSON Pointer (RFC 6901). Empty for the value itself. */
	readonly pointer?: string;
}

export type ValidationResult<Output> =
	| { readonly issues?: undefined; readonly value: Output }
	| { readonly issues: readonly ValidationIssue[] };

const readPath = (path: StandardSchemaV1.Issue["path"]): string[] =>
	(path ?? []).map((segment) =>
		String(typeof segment === "object" ? segment.key : segment),
	);

/**
 * Writes the JSON Pointer (RFC 6901) of a list of names.
 *
 * @example
 * toPointer(["body", "a/b"]); // "/body/a~1b"
 */
export const toPointer = (segments: readonly string[]): string =>
	segments
		.map((segment) => `/${segment.replaceAll("~", "~0").replaceAll("/", "~1")}`)
		.join("");

const readCode = (issue: StandardSchemaV1.Issue): string | undefined =>
	"code" in issue && typeof issue.code === "string" ? issue.code : undefined;

/**
 * Tells whether a value can be left out, as with an optional request body.
 * Asks the schema itself, because JSON Schema cannot say it. A schema that
 * validates asynchronously counts as required.
 */
export const acceptsUndefined = (schema: AnySchema): boolean => {
	try {
		const result = schema["~standard"].validate(undefined);

		if (result instanceof Promise) {
			// Only the kind of result matters here, so a failure must not stay unhandled.
			result.catch(() => null);
			return false;
		}

		return !result.issues;
	} catch {
		// Code inside the schema expected a value.
		return false;
	}
};

/**
 * Validates a value with any Standard Schema.
 *
 * @param schema - The schema to validate with.
 * @param value - The untrusted value.
 * @param options - `codes` adds the code of each issue, when the library gives one.
 * @returns The parsed value, or the list of issues.
 */
export const validateSchema = async <Schema extends AnySchema>(
	schema: Schema,
	value: unknown,
	{ codes = false }: { readonly codes?: boolean } = {},
): Promise<ValidationResult<SchemaOutput<Schema>>> => {
	const result = await schema["~standard"].validate(value);

	if (result.issues) {
		return {
			issues: result.issues.map((issue) => {
				const segments = readPath(issue.path);
				const code = codes ? readCode(issue) : undefined;

				return {
					message: issue.message,
					path: segments.join("."),
					pointer: toPointer(segments),
					...(code === undefined ? undefined : { code }),
				};
			}),
		};
	}

	// SAFETY: Standard Schema guarantees that a successful result holds the schema's output type.
	return { value: result.value as SchemaOutput<Schema> };
};

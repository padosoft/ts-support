import { type JsonSchema, toJsonSchema } from "./json-schema";
import type { AnySchema } from "./schema";

/**
 * How to read a proposal again. The answer at the address of its `Location`
 * header has a status field, and once approved, the address of the operation it
 * led to.
 */
export interface ApprovalFollow {
	/** The value of the status field that means yes. */
	readonly approved: string;
	/** Field with the address of the operation, set when approved. */
	readonly operation: string;
	/** The value that means nobody has decided. Any other means no. */
	readonly pending: string;
	/** Field that holds the status. */
	readonly status: string;
}

const isSchema = (value: unknown): value is JsonSchema =>
	typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The alternatives a schema stands for, through `anyOf`, `oneOf` and `$defs`.
 * `undefined` when they cannot be told.
 */
const branchesOf = (
	root: JsonSchema,
	schema: unknown,
	seen: ReadonlySet<string> = new Set(),
): readonly JsonSchema[] | undefined => {
	if (!isSchema(schema) || "allOf" in schema) {
		return undefined;
	}

	const { $defs: definitions } = root;
	const { $ref: reference, anyOf, oneOf } = schema;

	if (typeof reference === "string") {
		const name = reference.replace("#/$defs/", "");

		return isSchema(definitions) && !seen.has(name)
			? branchesOf(root, definitions[name], new Set([...seen, name]))
			: undefined;
	}

	const alternatives = anyOf ?? oneOf;

	if (!Array.isArray(alternatives)) {
		return [schema];
	}

	const branches = alternatives.map((part) => branchesOf(root, part, seen));

	return branches.every((part) => part !== undefined)
		? branches.flat()
		: undefined;
};

/** Whether a field with this schema can hold the value, as far as the schema says. */
const allows = (
	{ const: only, enum: values, type }: JsonSchema,
	value: string,
): boolean => {
	if (only !== undefined) {
		return only === value;
	}

	if (Array.isArray(values)) {
		return values.includes(value);
	}

	return type === undefined || [type].flat().includes("string");
};

/**
 * Refuses a `follow` that does not fit the body of the proposal. What the JSON
 * Schema of the body cannot show is accepted.
 *
 * @throws {Error} When the two values are equal, a field is missing, or the status cannot hold a value.
 */
export const checkApprovalFollow = (
	body: AnySchema,
	{ approved, operation, pending, status }: ApprovalFollow,
): void => {
	if (approved === pending) {
		throw new Error(
			`Expected \`approved\` and \`pending\` of \`follow\` to differ, found "${approved}" twice.`,
		);
	}

	let root: JsonSchema;

	try {
		root = toJsonSchema(body, "output");
	} catch {
		// A library that needs a converter shows nothing here.
		return;
	}

	const objects = branchesOf(root, root)?.filter(({ type }) => type !== "null");
	const shapes = objects?.map(({ properties }) => properties);

	if (!shapes?.every(isSchema)) {
		return;
	}

	for (const field of [status, operation]) {
		if (!shapes.some((shape) => Object.hasOwn(shape, field))) {
			throw new Error(
				`Expected the body of agentApproval to have the field "${field}" that \`follow\` names.`,
			);
		}
	}

	const held = shapes
		.filter((shape) => Object.hasOwn(shape, status))
		.map((shape) => branchesOf(root, shape[status]));

	if (!held.every((part) => part !== undefined)) {
		return;
	}

	for (const value of [approved, pending]) {
		if (!held.flat().some((schema) => allows(schema, value))) {
			throw new Error(
				`Expected the field "${status}" of agentApproval to allow "${value}".`,
			);
		}
	}
};

import type { StandardSchemaV1 } from "@standard-schema/spec";

import { checkKeys, type NoUnknownKeys } from "./check-keys";
import { type ComposedSchema, composeSchema } from "./composed-schema";
import type { Problem } from "./error";
import type { JsonSchema } from "./json-schema";
import {
	type AnySchema,
	type SchemaInput,
	type SchemaOutput,
	toPointer,
} from "./schema";
import { shareDefinitions } from "./share-definitions";

export const OPERATION_STATUSES: readonly [
	"queued",
	"running",
	"waiting",
	"succeeded",
	"failed",
	"cancelled",
] = ["queued", "running", "waiting", "succeeded", "failed", "cancelled"];

export type OperationStatus = (typeof OPERATION_STATUSES)[number];

export interface OperationProgress {
	readonly message?: string;
	/** `null` when it is not known. Never invent it. */
	readonly percent: number | null;
	readonly stage?: string;
}

/** The body that describes long work, the same shape for every kind of work. */
export interface OperationBody<Result = unknown, Progress = OperationProgress> {
	readonly cost: {
		readonly amount: string;
		readonly currency: string;
	} | null;
	readonly created_at: string;
	readonly error: Problem | null;
	readonly finished_at: string | null;
	readonly id: string;
	/** What is being done, for example `video.render`. */
	readonly kind: string;
	readonly object: "operation";
	readonly progress: Progress;
	readonly result: Result | null;
	readonly status: OperationStatus;
}

export interface OperationConfig {
	/** Shape of `progress`, when more than stage, percent and message is needed. */
	readonly progress?: AnySchema;
	readonly result: AnySchema;
}

/** Long work an endpoint starts. Made with {@link defineOperation}. */
export interface Operation<Config extends OperationConfig = OperationConfig> {
	readonly "~definedBy": "defineOperation";
	readonly def: Config;
}

/**
 * Says that an endpoint starts long work. It answers 202 with an
 * {@link OperationBody} and a `Location` header where it can be read.
 *
 * @example
 * defineEndpoint({ operation: defineOperation({ result: videoSchema }), responses: {}, ... })
 */
export const defineOperation = <const Config extends OperationConfig>(
	config: Config & NoUnknownKeys<Config, keyof OperationConfig>,
): Operation<Config> => {
	checkKeys(config, { progress: true, result: true }, "defineOperation");

	return { "~definedBy": "defineOperation", def: config };
};

type ProgressInput<Config extends OperationConfig> =
	Config["progress"] extends AnySchema
		? SchemaInput<Config["progress"]>
		: OperationProgress;

type ProgressOutput<Config extends OperationConfig> =
	Config["progress"] extends AnySchema
		? SchemaOutput<Config["progress"]>
		: OperationProgress;

/** The schema of the operation body of an endpoint, as a type. */
export type OperationSchema<Config extends OperationConfig> = ComposedSchema<
	OperationBody<SchemaInput<Config["result"]>, ProgressInput<Config>>,
	OperationBody<SchemaOutput<Config["result"]>, ProgressOutput<Config>>
>;

const isRecord = (value: unknown): value is JsonSchema =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const isTextOrNull = (value: unknown): boolean =>
	value === null || typeof value === "string";

const FIELDS: readonly (readonly [string, (value: unknown) => boolean])[] = [
	["object", (value) => value === "operation"],
	["id", (value) => typeof value === "string" && value !== ""],
	["kind", (value) => typeof value === "string" && value !== ""],
	["status", (value) => OPERATION_STATUSES.some((status) => status === value)],
	["cost", (value) => value === null || isRecord(value)],
	["error", (value) => value === null || isRecord(value)],
	["created_at", (value) => typeof value === "string"],
	["finished_at", isTextOrNull],
];

const isDefaultProgress = (value: unknown): value is OperationProgress =>
	isRecord(value) &&
	(value["percent"] === null || typeof value["percent"] === "number");

const nullableText = { anyOf: [{ type: "string" }, { type: "null" }] };

/**
 * Builds the schema of the operation body. Fields it does not know are removed,
 * and `result` and `progress` are checked with their own schemas.
 */
export const operationSchema = <Config extends OperationConfig>({
	def,
}: Operation<Config>): OperationSchema<Config> => {
	const validate = async (
		value: unknown,
	): Promise<
		StandardSchemaV1.Result<
			OperationBody<SchemaOutput<Config["result"]>, ProgressOutput<Config>>
		>
	> => {
		if (!isRecord(value)) {
			return { issues: [{ message: "Expected an operation object." }] };
		}

		const issues: StandardSchemaV1.Issue[] = [];
		const output: Record<string, unknown> = {};

		for (const [name, accepts] of FIELDS) {
			if (accepts(value[name])) {
				output[name] = value[name];
			} else {
				issues.push({ message: "Invalid value.", path: [name] });
			}
		}

		const parts: [string, AnySchema | undefined][] = [
			["result", def.result],
			["progress", def.progress],
		];

		for (const [name, schema] of parts) {
			const part = value[name];

			if (name === "result" && part === null) {
				output[name] = null;
			} else if (schema) {
				// two parts, checked in turn
				const result = await schema["~standard"].validate(part);

				if (result.issues) {
					for (const { message, path = [] } of result.issues) {
						issues.push({ message, path: [name, ...path] });
					}
				} else {
					output[name] = result.value;
				}
			} else if (name === "progress" && isDefaultProgress(part)) {
				output[name] = part;
			} else {
				issues.push({
					message: `Invalid value at ${toPointer([name])}.`,
					path: [name],
				});
			}
		}

		return issues.length > 0
			? { issues }
			: {
					// SAFETY: every field of the operation body was checked above.
					value: output as unknown as OperationBody<
						SchemaOutput<Config["result"]>,
						ProgressOutput<Config>
					>,
				};
	};

	return composeSchema(validate, (_direction, convert) => {
		const definitions: JsonSchema = {};
		const result = shareDefinitions("result", convert(def.result), definitions);
		const progress = def.progress
			? shareDefinitions("progress", convert(def.progress), definitions)
			: {
					properties: {
						message: { type: "string" },
						percent: { anyOf: [{ type: "number" }, { type: "null" }] },
						stage: { type: "string" },
					},
					required: ["percent"],
					type: "object",
				};
		const schema: JsonSchema = {
			properties: {
				cost: {
					anyOf: [
						{
							properties: {
								amount: { type: "string" },
								currency: { type: "string" },
							},
							required: ["amount", "currency"],
							type: "object",
						},
						{ type: "null" },
					],
				},
				created_at: { format: "date-time", type: "string" },
				error: { anyOf: [{ type: "object" }, { type: "null" }] },
				finished_at: nullableText,
				id: { type: "string" },
				kind: { type: "string" },
				object: { const: "operation", type: "string" },
				progress,
				result: { anyOf: [result, { type: "null" }] },
				status: { enum: [...OPERATION_STATUSES], type: "string" },
			},
			required: [...FIELDS.map(([name]) => name), "progress", "result"],
			type: "object",
		};

		return Object.keys(definitions).length > 0
			? { ...schema, $defs: definitions }
			: schema;
	});
};

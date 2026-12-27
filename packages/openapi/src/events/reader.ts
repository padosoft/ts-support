// Checks events that were read against the definitions that are known.

import type { EventDefinition } from "../event-definition";
import {
	type JsonSchema,
	type JsonSchemaConverters,
	toJsonSchema,
} from "../json-schema";
import { type AnySchema, validateSchema } from "../schema";

import type { CloudEvent, EventIssue } from "./envelope";
import { dropUnknownFields } from "./unknown-fields";

/** Most issues given for one event. */
export const MAX_ISSUES = 20;

/** Fields of the data of one event that its schema does not name. */
export interface UnknownFieldsReport {
	/** At most 20 dotted paths, each cut to 100 characters. */
	readonly fields: readonly string[];
	readonly id: string;
	readonly source: string;
	readonly type: string;
}

export interface EventReaderOptions {
	/** For schema libraries without Standard JSON Schema support. */
	readonly converters?: JsonSchemaConverters;
	readonly events: readonly EventDefinition[];
	/** Told about dropped fields, so that they can be logged. */
	readonly onUnknownFields?: (report: UnknownFieldsReport) => void;
}

export type CheckedEvent =
	| { readonly event: CloudEvent<unknown>; readonly issues?: undefined }
	| { readonly issues: readonly EventIssue[] };

/**
 * Makes a function that checks the data of an event against its definition:
 * unknown fields are dropped and reported, then the schema validates the rest.
 * An event of a type that is not defined is returned as it is.
 *
 * @throws {Error} When a data schema cannot be turned into JSON Schema.
 */
export const createEventReader = ({
	converters,
	events,
	onUnknownFields,
}: EventReaderOptions): ((event: CloudEvent) => Promise<CheckedEvent>) => {
	const known = new Map<string, { schema: AnySchema; shape: JsonSchema }>(
		events.map((definition) => [
			definition.wireType,
			{
				schema: definition.def.data,
				shape: toJsonSchema(definition.def.data, "input", converters, true),
			},
		]),
	);

	return async (event) => {
		const definition = known.get(event.type);

		if (!definition) {
			return { event };
		}

		const { complete, dropped, value } = dropUnknownFields(
			event.data,
			definition.shape,
		);

		if (!complete) {
			return { issues: [{ path: "data", rule: "is too complex to check" }] };
		}

		if (dropped.length > 0) {
			onUnknownFields?.({
				fields: dropped.slice(0, 20).map((field) => field.slice(0, 100)),
				id: event.id,
				source: event.source,
				type: event.type,
			});
		}
		const result = await validateSchema(definition.schema, value);

		return result.issues
			? {
					// Only the first are kept: there can be one for every value sent.
					issues: result.issues
						.slice(0, MAX_ISSUES)
						.map(({ message, path }) => ({
							path: path === "" ? "data" : `data.${path}`,
							rule: message,
						})),
				}
			: { event: { ...event, data: result.value } };
	};
};

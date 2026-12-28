import type { ApiModel } from "@padosoft/openapi/model";

import type { Classes, Field, FieldType, Report } from "./classes";
import type { PlacedEndpoint } from "./layout";
import type { LaravelServerOptions } from "./options";
import type { Registry } from "./registry";
import type { SchemaFiles } from "./schema-files";

export const PACKAGE = "Padosoft\\OpenApi";

/** What every part of the generator works with. */
export interface Context {
	/** Full name of the class that describes the API. */
	readonly api: string;
	readonly classes: Classes;
	readonly model: ApiModel;
	readonly options: LaravelServerOptions;
	readonly registry: Registry;
	readonly report: Report;
	readonly schemas: SchemaFiles;
}

/** One answer of an endpoint. */
export interface Answered {
	readonly body?: FieldType | "operation";
	/** Schema file, or `null` when there is no body. */
	readonly file: string | null;
	/** Response header names and whether they are always there. */
	readonly headers: readonly (readonly [name: string, required: boolean])[];
	readonly status: number;
}

/** An endpoint with everything its classes need. */
export interface BuiltEndpoint {
	readonly answers: readonly Answered[];
	readonly bodyRequired: boolean;
	/** Full names of the error classes it declares. */
	readonly errors: readonly string[];
	/** The parts of `…Input`. */
	readonly input: readonly Field[];
	/** Namespace of its classes. */
	readonly namespace: string;
	readonly placed: PlacedEndpoint;
	/** Schema files of the parts of the request. */
	readonly requestSchemas: Readonly<
		Partial<Record<"body" | "headers" | "params" | "query", string>>
	>;
}

/** The full name of one of the classes of an endpoint. */
export const classOf = (
	{ namespace, placed }: BuiltEndpoint,
	part: "Endpoint" | "Handler" | "Input" | "Reply",
): string => `${namespace}\\${placed.name}${part}`;

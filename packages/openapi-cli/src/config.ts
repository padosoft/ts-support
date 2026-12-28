import type { Contract, JsonSchemaConverters } from "@padosoft/openapi";
import type { SchemaAdapter } from "@padosoft/openapi/validation";

import type { Output } from "./generators/types";

/** Names of an endpoint being created. */
export interface NewEndpoint {
	/** Name in kebab-case, as in the file names. */
	readonly file: string;
	/** Folder of the group, in kebab-case. */
	readonly folder: string;
	readonly group: string;
	readonly name: string;
}

/** A file for `openapi new` to create. */
export interface NewFile {
	readonly content: string;
	/** Relative to the config file. */
	readonly path: string;
}

/**
 * The settings of the `openapi` command. Give the API as `contract` or as
 * `api`, and what to generate as `outputs` or as `clientDir`, `clientName` and
 * `contractImport`.
 */
export interface ContractToolConfig {
	/** Path segments that are actions, allowed although they are verbs. */
	readonly actions?: readonly string[];
	/** How to find custom rules of schema libraries other than Zod. */
	readonly adapters?: readonly SchemaAdapter[];
	/** File that exports the API as `api` or `contract`, relative to the config file. */
	readonly api?: string;
	/** Model of the last release, for `openapi diff`. Defaults to `openapi/baseline.json`. */
	readonly baseline?: string;
	/** Folder of the generated client, relative to the config file. */
	readonly clientDir?: string;
	/** Class name of the generated client, for example `NotesClient`. */
	readonly clientName?: string;
	readonly contract?: Contract;
	/** Where generated code imports the type of the contract from. */
	readonly contractImport?: { readonly module: string; readonly name: string };
	readonly converters?: JsonSchemaConverters;
	/**
	 * Folder with one folder per group and one `*.endpoint.ts` per endpoint.
	 * Defaults to `src/endpoints`.
	 */
	readonly endpointsDir?: string;
	/** Folder with one `*.event.ts` per event. Defaults to `src/events`. */
	readonly eventsDir?: string;
	/**
	 * Folder with one folder per group and one `*.handler.ts` per endpoint.
	 * Defaults to `src/handlers`. `false` when the handlers are not TypeScript.
	 */
	readonly handlersDir?: false | string;
	/** Where a new handler imports the result of `createImplementer` from. */
	readonly implementerImport?: {
		readonly module: string;
		readonly name: string;
	};
	/** Languages of the servers and clients. `php` turns on the opaque rule check. */
	readonly languages?: readonly string[];
	readonly outputs?: readonly Output[];
	/** Path before every endpoint, for the OpenAPI document and the mock. */
	readonly serverUrl?: string;
	/** The test that `openapi new endpoint` creates. Leave it out to create none. */
	readonly testFile?: (endpoint: NewEndpoint) => NewFile;
}

/** Defines the settings of the `openapi` command, in `openapi.config.ts`. */
export const defineConfig = <const Config extends ContractToolConfig>(
	config: Config,
): Config => config;

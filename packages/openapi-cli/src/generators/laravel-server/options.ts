import type { AnySchema } from "@padosoft/openapi";

import { isRecord } from "../../json";

/** Where the scaffolds of the handlers go. */
export interface LaravelHandlers {
	/** Folder relative to the output folder, such as `app/Http/Api`. */
	readonly dir: string;
	/** Namespace of that folder. Map it in `openapi.handlers` of the application. */
	readonly namespace: string;
	/** Class the scaffolded tests extend. Defaults to `Tests\TestCase`. */
	readonly testCase?: string;
}

/** The kind of record an endpoint acts on, and the path parameter with its id. */
export interface LaravelSubject {
	readonly kind: string;
	readonly parameter: string;
}

/** Options of the Laravel server. */
export interface LaravelServerOptions {
	/** Class that describes the API. Defaults to the title with `Api` after it. */
	readonly apiClass?: string;
	/** PHP names of endpoints by id and of events by wire type, where the rule gives a poor or taken one. */
	readonly classNames?: Readonly<Record<string, string>>;
	/** Folder of the generated code inside the output folder. Defaults to the output folder. */
	readonly generatedDir?: string;
	/** Writes a handler and a failing test for each endpoint, once. */
	readonly handlers?: LaravelHandlers;
	/** Namespace of the generated code, such as `App\Api`. */
	readonly namespace: string;
	/** Names of server rules by endpoint id and then pointer, such as `/body/isbn`. */
	readonly ruleNames?: Readonly<
		Record<string, Readonly<Record<string, string>>>
	>;
	/** Start of the `$id` of every schema file, ending in `/`. */
	readonly schemaBase?: string;
	/** Records of endpoints by id, where the path does not tell. `false` for none. */
	readonly subjects?: Readonly<Record<string, LaravelSubject | false>>;
}

const NAMESPACE = /^[A-Za-z_]\w*(?:\\[A-Za-z_]\w*)*$/u;
const CLASS = /^[A-Z]\w*$/u;
const FOLDER = /^[\w.-]+(?:\/[\w.-]+)*$/u;

const isFolder = (value: unknown): boolean =>
	typeof value === "string" &&
	FOLDER.test(value) &&
	!value.split("/").some((part) => part === "." || part === "..");

const matches = (value: unknown, pattern: RegExp): boolean =>
	typeof value === "string" && pattern.test(value);

const findProblems = (value: unknown): string[] => {
	if (!isRecord(value)) {
		return ["Expected an object of options."];
	}
	const { apiClass, generatedDir, handlers, namespace, schemaBase } = value;
	const problems: string[] = [];
	if (!matches(namespace, NAMESPACE)) {
		problems.push('Expected `namespace` such as "App\\Api".');
	}
	if (apiClass !== undefined && !matches(apiClass, CLASS)) {
		problems.push("Expected `apiClass` to be a PHP class name.");
	}
	if (generatedDir !== undefined && !isFolder(generatedDir)) {
		problems.push("Expected `generatedDir` to be a folder inside `dir`.");
	}
	if (schemaBase !== undefined && !matches(schemaBase, /^[a-z]+:\S*\/$/u)) {
		problems.push("Expected `schemaBase` to be a URI that ends in `/`.");
	}
	if (handlers !== undefined) {
		const fine =
			isRecord(handlers) &&
			isFolder(handlers["dir"]) &&
			matches(handlers["namespace"], NAMESPACE) &&
			(handlers["testCase"] === undefined ||
				matches(handlers["testCase"], NAMESPACE));
		if (!fine) {
			problems.push("Expected `handlers` with a `dir` and a `namespace`.");
		}
	}
	return problems;
};

/** A Standard Schema for {@link LaravelServerOptions}. */
export const laravelOptionsSchema: AnySchema = {
	"~standard": {
		validate: (value: unknown) => {
			const issues = findProblems(value).map((message) => ({ message }));
			return issues.length > 0 ? { issues } : { value };
		},
		vendor: "openapi-cli",
		version: 1,
	},
};

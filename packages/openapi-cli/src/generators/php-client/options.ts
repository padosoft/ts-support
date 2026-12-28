import type { AnySchema } from "@padosoft/openapi";

import { isRecord } from "../../json";

/** Options of the PHP client. */
export interface PhpClientOptions {
	/** PHP names of endpoints by id, as in the Laravel server. */
	readonly classNames?: Readonly<Record<string, string>>;
	/** Class of the client. Defaults to the title with `Client` after it. */
	readonly clientName?: string;
	/** Namespace of the generated code, such as `Padosoft\Editorial\Api`. */
	readonly namespace: string;
}

const NAMESPACE = /^[A-Za-z_]\w*(?:\\[A-Za-z_]\w*)*$/u;

const findProblems = (value: unknown): string[] => {
	if (!isRecord(value)) {
		return ["Expected an object of options."];
	}
	const { clientName, namespace } = value;
	const problems: string[] = [];
	if (typeof namespace !== "string" || !NAMESPACE.test(namespace)) {
		problems.push('Expected `namespace` such as "App\\Api".');
	}
	if (
		clientName !== undefined &&
		!(typeof clientName === "string" && /^[A-Z]\w*$/u.test(clientName))
	) {
		problems.push("Expected `clientName` to be a PHP class name.");
	}
	return problems;
};

/** A Standard Schema for {@link PhpClientOptions}. */
export const phpClientOptionsSchema: AnySchema = {
	"~standard": {
		validate: (value: unknown) => {
			const issues = findProblems(value).map((message) => ({ message }));
			return issues.length > 0 ? { issues } : { value };
		},
		vendor: "openapi-cli",
		version: 1,
	},
};

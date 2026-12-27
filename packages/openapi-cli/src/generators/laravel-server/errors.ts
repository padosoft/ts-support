import { builtInErrors } from "@padosoft/openapi";
import { findBuiltInError, toCodeCase } from "@padosoft/openapi/internal";
import type { ModelEndpoint, ModelError } from "@padosoft/openapi/model";

import {
	declaredType,
	docType,
	type FieldType,
	needsShape,
	shapeOf,
} from "./classes";
import { type Context, PACKAGE } from "./context";
import type { PlacedEndpoint } from "./layout";
import { createNameSet, identifier, isReserved, studly } from "./names";
import { createImports, phpClass, phpString } from "./php";

/** True for a failure the runtime has of its own. */
const isBuiltIn = ({
	code,
	description,
	details,
	status,
}: ModelError): boolean => {
	const found = findBuiltInError(code);
	return (
		found !== undefined &&
		found.status === status &&
		found.description === description &&
		!details &&
		Object.values(builtInErrors).some(
			({ def }) =>
				def.code === found.code &&
				(def.code === code || toCodeCase(def.code, "snake_case") === code),
		)
	);
};

const writeError = (
	namespace: string,
	name: string,
	error: ModelError,
	details: FieldType | undefined,
): string => {
	const imports = createImports(namespace, name);
	const base = imports.use(`${PACKAGE}\\Problems\\ApiProblem`);
	const parameters: string[] = [];
	let doc = "";
	if (details) {
		const described = docType(details, imports.use);
		if (described) {
			doc = `    /** @param ${described} $details */\n`;
		}
		// `ApiProblem` takes an object or an array as details.
		const plain = details.native === "mixed";
		const declared = plain
			? "array|object"
			: declaredType(details, imports.use);
		parameters.push(`${declared} $details`);
	}
	parameters.push("?string $detail = null");
	const map = details?.list?.attribute === "MapOf";
	let passed = details ? "$details" : "null";
	if (map || details?.object) {
		passed = "(object) $details";
	}
	if (details && !details.object && needsShape(details)) {
		const serializer = imports.use(`${PACKAGE}\\Data\\Serializer`);
		passed = `(object) (new ${serializer})->toWire($details, ${shapeOf(details, imports.use)})`;
	}
	return phpClass(
		namespace,
		imports,
		`final class ${name} extends ${base}
{
    public const CODE = ${phpString(error.code)};

    public const STATUS = ${Math.trunc(error.status)};

${doc}    public function __construct(${parameters.join(", ")})
    {
        parent::__construct(
            self::CODE,
            self::STATUS,
            ${phpString(error.description)},
            $detail,
            ${passed},
            resolution: ${phpString(error.resolution)},
        );
    }
}
`,
	);
};

/** The error classes of the API, and which of them each endpoint declares. */
export interface ErrorClasses {
	/** PHP files by full class name. */
	readonly files: readonly (readonly [string, string])[];
	readonly of: (endpoint: ModelEndpoint) => readonly string[];
}

/** Writes the class of one error. */
export type WriteError = (
	namespace: string,
	name: string,
	error: ModelError,
	details: FieldType | undefined,
	context: Pick<Context, "classes">,
) => string;

export const buildErrors = (
	context: Pick<Context, "classes" | "registry" | "report">,
	placed: readonly PlacedEndpoint[],
	root: string,
	write: WriteError = writeError,
): ErrorClasses => {
	const { classes, registry, report } = context;
	const found = new Map<
		string,
		{ readonly error: ModelError; readonly groups: Set<string> }
	>();
	const keyOf = (error: ModelError): string => JSON.stringify(error);
	for (const { endpoint, folders } of placed) {
		for (const error of endpoint.errors) {
			if (isBuiltIn(error)) {
				continue;
			}
			const entry = found.get(keyOf(error)) ?? {
				error,
				groups: new Set<string>(),
			};
			entry.groups.add(folders.join("\\"));
			found.set(keyOf(error), entry);
		}
	}

	const names = new Map<string, ReturnType<typeof createNameSet>>();
	const classNames = new Map<string, string>();
	const files: [string, string][] = [];
	for (const [key, { error, groups }] of found) {
		const [group = "", ...others] = groups;
		// An error of several groups lies beside them.
		const namespace = [root, others.length > 0 ? "" : group, "Errors"]
			.filter(Boolean)
			.join("\\");
		const taken = names.get(namespace) ?? createNameSet();
		names.set(namespace, taken);
		let wanted = identifier(studly(error.code), "Failure");
		if (isReserved(wanted)) {
			wanted = `${wanted}Error`;
		}
		const name = taken.take(wanted);
		if (name !== wanted || taken.has(`${name}Details`)) {
			report(
				"name_clash",
				`Two different errors become the class ${namespace}\\${wanted}.`,
				"Define the error once, or give one of them another code.",
			);
		}
		taken.take(`${name}Details`);
		classNames.set(key, `${namespace}\\${name}`);
		let details: FieldType | undefined;
		if (error.details) {
			const added = registry.add(error.details, "output", `${name}Details`);
			details = classes.typeOf(added, {
				name: `${name}Details`,
				namespace,
				side: "response",
			});
			if (!(details.native === "mixed" || details.native === "array")) {
				if (details.native !== "stdClass" && !details.native.includes("\\")) {
					report(
						"unsupported_by_php",
						`The details of the error "${error.code}" are not an object.`,
						"Make `details` an object.",
					);
					details = { native: "mixed", nullable: false };
				}
			}
		}
		files.push([
			`${namespace}\\${name}`,
			write(namespace, name, error, details, context),
		]);
	}

	return {
		files,
		of: (endpoint) => [
			...new Set(
				endpoint.errors.flatMap((error) => {
					const name = classNames.get(keyOf(error));
					return name ? [name] : [];
				}),
			),
		],
	};
};

import type { ModelEndpoint } from "@padosoft/openapi/model";

import {
	type Classes,
	declaredType,
	docType,
	type Field,
	type FieldType,
	needsShape,
	shapeOf,
	typeName,
} from "../laravel-server/classes";
import type { PlacedEndpoint } from "../laravel-server/layout";
import { camel, identifier } from "../laravel-server/names";
import { type Imports, phpComment, phpString } from "../laravel-server/php";
import { decoderOf, RUNTIME } from "./decode";

/** One part of the input of an endpoint. */
export interface Part {
	readonly required: boolean;
	readonly type: FieldType;
}

export interface Success {
	readonly status: number;
	/** Left out when there is no body. */
	readonly type?: FieldType;
}

/** An endpoint with its PHP types. */
export interface ClientMethod {
	readonly approval: boolean;
	/** Full names of the classes of its declared errors. */
	readonly errors: readonly string[];
	readonly input: Readonly<
		Partial<Record<"body" | "headers" | "params" | "query", Part>>
	>;
	/** Set for long work. */
	readonly operation?: FieldType | undefined;
	readonly placed: PlacedEndpoint;
	readonly successes: readonly Success[];
}

const PARTS = ["params", "body", "query", "headers"] as const;

const docOf = (
	{ description, errors, method, path, summary, deprecated }: ModelEndpoint,
	extra: readonly string[],
): string => {
	const lines = [
		phpComment(summary),
		"",
		phpComment(description),
		"",
		`\`${method} ${phpComment(path)}\``,
		...errors.map(
			({ code, description: about }) =>
				`- error \`${phpComment(code)}\`: ${phpComment(about)}`,
		),
		"",
		...(deprecated ? [`@deprecated ${phpComment(deprecated)}`, ""] : []),
		...extra,
	];
	return `    /**\n${lines.map((line) => `     *${line ? ` ${line}` : ""}\n`).join("")}     */\n`;
};

/** The parameters of the method, the required ones first. */
const signatureOf = (
	{ input, placed }: ClientMethod,
	imports: Imports,
): { readonly parameters: string; readonly sent: readonly string[] } => {
	const required: string[] = [];
	const optional: string[] = [];
	const sent: string[] = [];
	const docs: string[] = [];
	for (const part of PARTS) {
		const found = input[part];
		if (!found) {
			continue;
		}
		const type = declaredType(found.type, imports.use);
		if (found.required) {
			required.push(`${type} $${part}`);
		} else {
			const empty =
				type === "mixed" || type.startsWith("?") ? type : `?${type}`;
			optional.push(`${empty} $${part} = null`);
		}
		const doc = docType(found.type, imports.use);
		if (doc) {
			docs.push(part);
		}
		// A body that is no data class cannot say itself which empty arrays are objects.
		const { type: whole } = found;
		const shaped =
			part === "body" &&
			(whole.list?.attribute === "MapOf" || needsShape(whole));
		sent.push(
			shaped
				? `body: (new ${imports.use("Padosoft\\OpenApi\\Data\\Serializer")})->toWire($body, ${shapeOf(whole, imports.use)})`
				: `${part}: $${part}`,
		);
	}
	if (placed.endpoint.concurrency) {
		required.push("string $ifMatch");
		sent.push("ifMatch: $ifMatch");
	}
	optional.push(`?${imports.use(`${RUNTIME}\\CallOptions`)} $options = null`);
	sent.push("options: $options");
	return { parameters: [...required, ...optional].join(", "), sent };
};

const paramDocs = (
	{ input }: ClientMethod,
	imports: Imports,
): readonly string[] =>
	PARTS.flatMap((part) => {
		const found = input[part];
		const doc = found && docType(found.type, imports.use);
		return doc
			? [`@param  ${doc}${found.required ? "" : "|null"}  $${part}`]
			: [];
	});

const endpointOf = (
	{ approval, errors, operation, placed, successes }: ClientMethod,
	imports: Imports,
): string => {
	const { endpoint } = placed;
	const statuses = operation
		? "202"
		: successes.map(({ status }) => Math.trunc(status)).join(", ");
	const args = [
		phpString(endpoint.id),
		phpString(endpoint.method),
		phpString(endpoint.path),
		`[${statuses}]`,
	];
	if (endpoint.idempotency) {
		args.push("idempotent: true");
	}
	if (approval) {
		args.push("approval: true");
	}
	if (errors.length > 0) {
		const map = errors.map((name) => {
			const short = imports.use(name);
			return `${short}::CODE => ${short}::class`;
		});
		args.push(`errors: [${map.join(", ")}]`);
	}
	return `new ${imports.use(`${RUNTIME}\\ClientEndpoint`)}(${args.join(", ")})`;
};

/** The decoder of the answer, and the type of the data it gives. */
const answerOf = (
	{ successes }: ClientMethod,
	classes: Classes,
	imports: Imports,
): { readonly closure: string; readonly doc: string } => {
	const found = successes.map(({ status, type }) => ({
		status,
		...(type
			? decoderOf(type, "$body", classes, imports)
			: { doc: "null", expression: "null", native: "null" }),
	}));
	const distinct = [...new Set(found.map(({ expression }) => expression))];
	const doc = [
		...new Set(found.flatMap((each) => each.doc.split(/\|(?=null)/u))),
	];
	const [first] = found;
	if (distinct.length <= 1) {
		const expression = first?.expression ?? "null";
		const parameter = expression === "null" ? "" : "mixed $body";
		return {
			closure: `static fn (${parameter}): ${first?.native ?? "null"} => ${expression}`,
			doc: doc.join("|") || "null",
		};
	}
	const natives = [
		...new Set(
			found.flatMap(({ native }) =>
				native.startsWith("?") ? [native.slice(1), "null"] : [native],
			),
		),
	];
	const arms = found
		.map(
			({ expression, status }, index) =>
				`                ${index === found.length - 1 ? "default" : Math.trunc(status)} => ${expression},\n`,
		)
		.join("");
	return {
		closure: `static fn (mixed $body, int $status): ${natives.includes("mixed") ? "mixed" : natives.join("|")} => match ($status) {\n${arms}            }`,
		doc: doc.join("|"),
	};
};

/** The expression for the cursor the caller began at. */
const startOf = (
	field: Field | undefined,
	required: boolean,
): string | undefined => {
	if (!(field && ["mixed", "string"].includes(field.type.native))) {
		return undefined;
	}
	const read = `$query->${field.name}`;
	const plain =
		field.type.native === "string" && !(field.optional || field.type.nullable);
	if (required) {
		return plain ? read : `is_string(${read}) ? ${read} : null`;
	}
	return plain
		? `$query?->${field.name}`
		: `$query !== null && is_string(${read}) ? ${read} : null`;
};

/** The field of a page that holds the items, and the one with the next cursor. */
const pagesOf = (
	{ input, placed, successes }: ClientMethod,
	classes: Classes,
):
	| {
			readonly cursor: string;
			readonly items: string;
			readonly next: { readonly name: string; readonly plain: boolean };
			readonly page: string;
			readonly start: string | undefined;
	  }
	| undefined => {
	const { pagination } = placed.endpoint;
	const page = successes[0]?.type?.native;
	if (
		!(
			page &&
			pagination &&
			"style" in pagination &&
			pagination.style === "cursor"
		)
	) {
		return undefined;
	}
	const fields = classes.fieldsOf(page);
	const items = fields?.find(({ wire }) => wire === pagination.response.items);
	const next = fields?.find(({ wire }) => wire === pagination.response.next);
	// Only a list that is always there can be walked.
	if (
		!(
			items?.type.list &&
			!(items.optional || items.type.nullable) &&
			next &&
			next.type.native === "string"
		)
	) {
		return undefined;
	}
	const query = input.query?.type.native;
	const start = query
		? classes
				.fieldsOf(query)
				?.find(({ wire }) => wire === pagination.request.cursor)
		: undefined;
	return {
		cursor: pagination.request.cursor,
		items: items.name,
		next: {
			name: next.name,
			plain: !(next.optional || next.type.nullable),
		},
		page,
		start: startOf(start, input.query?.required === true),
	};
};

/** One method of a group of the client. */
export const writeMethod = (
	built: ClientMethod,
	name: string,
	classes: Classes,
	imports: Imports,
): string => {
	const { operation, placed } = built;
	const { endpoint } = placed;
	const connection = "$this->connection";
	const { parameters, sent } = signatureOf(built, imports);
	const given = paramDocs(built, imports);
	const call = (extra: readonly string[] = []): string =>
		`${connection}->call(${["$endpoint", ...sent, ...extra].join(", ")})`;
	const declare = `        $endpoint = ${endpointOf(built, imports)};\n`;
	const method = (returns: string, returnDoc: string, body: string): string =>
		`${docOf(endpoint, [...given, `@return ${returnDoc}`])}    public function ${name}(${parameters}): ${returns}
    {
${declare}
${body}    }
`;

	if (operation) {
		const type = imports.use(`${RUNTIME}\\OperationCall`);
		const decoder = decoderOf(operation, "$result", classes, imports);
		return method(
			type,
			`${type}<${decoder.doc}>`,
			`        return new ${type}(
            ${connection},
            ${call()},
            static fn (mixed $result): ${decoder.native} => ${decoder.expression},
            $options,
        );
`,
		);
	}

	const result = imports.use(`${RUNTIME}\\Result`);
	const pages = pagesOf(built, classes);
	const answer = answerOf(built, classes, imports);
	if (!pages) {
		return method(
			result,
			`${result}<${answer.doc}>`,
			`        return ${connection}->result(
            ${call()},
            ${answer.closure},
        );
`,
		);
	}

	const type = imports.use(`${RUNTIME}\\Pages`);
	const page = imports.use(pages.page);
	const item = classes
		.fieldsOf(pages.page)
		?.find(({ name: field }) => field === pages.items)?.type.list;
	let itemDoc = "mixed";
	if (item) {
		const plain = `${item.nullableItem ? "?" : ""}${typeName(item.item, imports.use)}`;
		itemDoc = (item.of && docType(item.of, imports.use)) ?? plain;
	}
	const next = pages.next.plain
		? `$page->${pages.next.name}`
		: `is_string($page->${pages.next.name}) ? $page->${pages.next.name} : null`;
	const start = pages.start ? `,\n            ${pages.start}` : "";
	return method(
		type,
		`${type}<${page}, ${itemDoc}>`,
		`        return new ${type}(
            ${phpString(endpoint.id)},
            fn (?string $cursor): ${result} => ${connection}->result(
                ${call([`override: [${phpString(pages.cursor)} => $cursor]`])},
                ${answer.closure},
            ),
            static fn (${page} $page): array => $page->${pages.items},
            static fn (${page} $page): ?string => ${next}${start},
        );
`,
	);
};

/** The name of the method, from the last part of the id. */
export const methodName = ({ name }: ModelEndpoint): string =>
	identifier(camel(name), "call");

import {
	declaredType,
	docType,
	type Field,
	type FieldType,
	needsShape,
	shapeOf,
} from "./classes";
import {
	type Answered,
	type BuiltEndpoint,
	type Context,
	PACKAGE,
} from "./context";
import { camel, createNameSet, identifier, lowerFirst, words } from "./names";
import {
	createImports,
	type Imports,
	paramDoc,
	phpClass,
	phpString,
} from "./php";

const METHODS: Readonly<Record<number, string>> = {
	200: "ok",
	201: "created",
	202: "accepted",
	204: "noContent",
};

/** Response headers that the runtime or the reply itself writes. */
const HANDLED = new Set([
	"content-type",
	"deprecation",
	"etag",
	"idempotency-replayed",
	"link",
	"location",
	"retry-after",
	"sunset",
]);

const bodyName = (built: BuiltEndpoint, type: FieldType): string => {
	if (built.placed.endpoint.pagination) {
		return "page";
	}
	if (type.native.includes("\\")) {
		const short = type.native.slice(type.native.lastIndexOf("\\") + 1);
		const last = lowerFirst(words(short).at(-1) ?? "");
		return last && last !== "this" ? identifier(last, "body") : "body";
	}
	return type.list?.attribute === "ListOf" ? "items" : "body";
};

/** The revision a data class holds, when it has one that can make an `ETag`. */
const hasRevision = (fields: readonly Field[] | undefined): boolean =>
	fields?.some(
		({ name, optional, type }) =>
			name === "revision" &&
			!(optional || type.nullable) &&
			(type.native === "int" || type.native === "string"),
	) ?? false;

const writeMethod = (
	context: Context,
	built: BuiltEndpoint,
	answer: Answered,
	imports: Imports,
): string => {
	const { body, headers, status } = answer;
	const answerClass = imports.use(`${PACKAGE}\\Http\\Answer`);
	const method = METHODS[status] ?? `status${Math.trunc(status)}`;
	const lower = new Set(headers.map(([name]) => name.toLowerCase()));
	const taken = createNameSet(["answer", "this"]);
	const parameters: string[] = [];
	const docs: [string, string][] = [];
	const calls: string[] = [];
	let value = "null";
	let typed: FieldType | undefined;

	if (body === "operation") {
		parameters.push(
			`${imports.use(`${PACKAGE}\\Operations\\Operation`)} $${taken.take("operation")}`,
		);
	} else if (body) {
		typed = body;
		const name = taken.take(bodyName(built, body));
		parameters.push(`${declaredType(body, imports.use)} $${name}`);
		const doc = docType(body, imports.use);
		if (doc) {
			docs.push([doc, name]);
		}
		value = body.list?.attribute === "MapOf" ? `(object) $${name}` : `$${name}`;
		if (needsShape(body)) {
			const serializer = imports.use(`${PACKAGE}\\Data\\Serializer`);
			value = `(new ${serializer})->toWire($${name}, ${shapeOf(body, imports.use)})`;
		}
		if (lower.has("etag") && !body.nullable) {
			if (hasRevision(context.classes.fieldsOf(body.native))) {
				calls.push(`withRevision($${name}->revision)`);
			}
		}
	}
	if (lower.has("etag") && calls.length === 0) {
		const name = taken.take("revision");
		parameters.push(`int|string $${name}`);
		calls.push(`withRevision($${name})`);
	}
	if (lower.has("location") && body !== "operation") {
		const name = taken.take("location");
		parameters.push(`string $${name}`);
		calls.push(`withLocation($${name})`);
	}
	const optional: (readonly [string, string])[] = [];
	const extra = headers
		.filter(([name]) => !HANDLED.has(name.toLowerCase()))
		.toSorted(([, left], [, right]) => Number(right) - Number(left));
	for (const [header, required] of extra) {
		const name = taken.take(identifier(camel(header), "header"));
		parameters.push(required ? `string $${name}` : `?string $${name} = null`);
		if (required) {
			calls.push(`withHeader(${phpString(header)}, $${name})`);
		} else {
			optional.push([header, name]);
		}
	}

	const factory =
		body === "operation"
			? `${answerClass}::operation($operation)`
			: status === 204 && !body
				? `${answerClass}::noContent()`
				: `${answerClass}::json(${Math.trunc(status)}, ${value})`;
	const chain = `${factory}${calls.map((call) => `->${call}`).join("")}`;
	const lines =
		optional.length === 0
			? `        return new self(${chain});\n`
			: `        $answer = ${chain};
${optional
	.map(
		([header, name]) => `
        if ($${name} !== null) {
            $answer = $answer->withHeader(${phpString(header)}, $${name});
        }
`,
	)
	.join("")}
        return new self($answer);
`;
	// A required parameter cannot follow one with a default.
	const ordered = [
		...parameters.filter((parameter) => !parameter.endsWith("= null")),
		...parameters.filter((parameter) => parameter.endsWith("= null")),
	];
	const comment = typed ? paramDoc(docs) : "";
	return `${comment}    public static function ${method}(${ordered.join(", ")}): self
    {
${lines}    }

`;
};

/** The `…Reply` class, with one named constructor for each status. */
export const writeReply = (context: Context, built: BuiltEndpoint): string => {
	const { namespace, placed } = built;
	const declared = `${placed.name}Reply`;
	const imports = createImports(namespace, declared);
	const reply = imports.use(`${PACKAGE}\\Http\\Reply`);
	const answerClass = imports.use(`${PACKAGE}\\Http\\Answer`);
	const methods = built.answers
		.map((answer) => writeMethod(context, built, answer, imports))
		.join("");
	return phpClass(
		namespace,
		imports,
		`final readonly class ${declared} implements ${reply}
{
    private function __construct(private ${answerClass} $answer) {}

${methods}    public function answer(): ${answerClass}
    {
        return $this->answer;
    }
}
`,
	);
};

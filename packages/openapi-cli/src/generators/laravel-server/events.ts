import type { ApiModel } from "@padosoft/openapi/model";

import { isRecord, type JsonRecord, toRecord } from "../../json";
import { declaredType, type FieldType, needsShape, shapeOf } from "./classes";
import { type Context, PACKAGE } from "./context";
import { listSchemas, mapSchema } from "./json-schema";
import { createNameSet, identifier, isReserved, kebab, studly } from "./names";
import { createImports, phpClass, phpComment, phpString } from "./php";
import { hasForeignPattern } from "./unsupported";

/** The classes of the events, by full name, and their schema files by path. */
export interface EventFiles {
	readonly classes: readonly (readonly [string, string])[];
	readonly schemas: readonly (readonly [string, string])[];
}

type ModelEvent = NonNullable<ApiModel["events"]>[number];

const EVENTS = `${PACKAGE}\\Events`;
const FOLDER = "json-schemas/events";

/** `com.example.note.saved` is `NoteSaved`; a later version adds `V2`. */
const className = ({ type, version }: ModelEvent): string =>
	identifier(
		`${studly(type.split(".").slice(-2).join(" "))}${version > 1 ? `V${version}` : ""}`,
		"Event",
	);

/**
 * The schema of `data` as a file of its own. It keeps its `$defs`, because an
 * event schema may refer to nothing else, and no schema inside it may have an id.
 */
const schemaFile = (schema: unknown, id: string): string => {
	const plain = toRecord(
		mapSchema(schema, (node) => {
			const { $anchor, $id, $schema, ...rest } = node;
			return rest;
		}),
	);
	return `${JSON.stringify(
		{
			$schema: "https://json-schema.org/draft/2020-12/schema",
			$id: id,
			...plain,
		},
		null,
		4,
	)}\n`;
};

/** Every schema of a document, those of its definitions included. */
const allSchemas = (schema: JsonRecord): JsonRecord[] => {
	const definitions = schema["$defs"];
	return [
		schema,
		...(isRecord(definitions) ? Object.values(definitions) : []),
	].flatMap(listSchemas);
};

/** How `toEvent()` fills the parts of the source. */
const sourceOf = (
	template: string,
): { readonly expression: string; readonly parts: readonly string[] } => {
	const taken = createNameSet([
		"factory",
		"subject",
		"causedBy",
		"data",
		"this",
	]);
	const names = new Map<string, string>();
	const pieces = template
		.split(/\{([A-Za-z][A-Za-z0-9]*)\}/u)
		.map((piece, index) => {
			if (index % 2 === 0) {
				return piece ? phpString(piece) : "";
			}
			const name = names.get(piece) ?? taken.take(piece);
			names.set(piece, name);
			return `rawurlencode($${name})`;
		});
	return {
		expression: pieces.filter(Boolean).join("."),
		parts: [...names.values()],
	};
};

const writeEvent = (
	namespace: string,
	name: string,
	event: ModelEvent,
	data: FieldType,
	about: string,
	dataSchema: string | undefined,
): string => {
	const imports = createImports(namespace, name);
	const factory = imports.use(`${EVENTS}\\EventFactory`);
	const envelope = imports.use(`${EVENTS}\\CloudEvent`);
	const invalid = imports.use("InvalidArgumentException");
	const record = imports.use("stdClass");
	const type = declaredType(data, imports.use);
	const source = sourceOf(event.source);
	const guards = source.parts
		.map(
			(part) => `        if ($${part} === '') {
            throw new ${invalid}(${phpString(`The source of ${event.wireType} needs a value for "${part}".`)});
        }

`,
		)
		.join("");
	let wire = "$this->data";
	let before = "";
	let read = `$event->data ?? new ${record}`;
	if (data.native !== "stdClass") {
		const serializer = imports.use(`${PACKAGE}\\Data\\Serializer`);
		const shape = needsShape(data) ? `, ${shapeOf(data, imports.use)}` : "";
		before = `        $data = (new ${serializer})->toWire($this->data${shape});
        assert($data instanceof ${record});

`;
		wire = "$data";
		const hydrator = imports.use(`${PACKAGE}\\Data\\Hydrator`);
		read = `(new ${hydrator})->hydrate(${type}::class, ${read})`;
	}
	const constants = [
		`    public const TYPE = ${phpString(event.wireType)};\n`,
		`    /** Who says it. The \`{name}\` parts are parameters of \`toEvent()\`. */\n    public const SOURCE = ${phpString(event.source)};\n`,
		...(dataSchema
			? [`    public const DATA_SCHEMA = ${phpString(dataSchema)};\n`]
			: []),
	].join("\n");
	const parameters = [
		`${factory} $factory`,
		...source.parts.map((part) => `string $${part}`),
		"?string $subject = null",
		`?${envelope} $causedBy = null`,
	].join(", ");
	const given = [
		"self::TYPE",
		wire,
		"subject: $subject",
		`source: ${source.expression}`,
		...(dataSchema ? ["dataSchema: self::DATA_SCHEMA"] : []),
		"causedBy: $causedBy",
	].join(", ");
	return phpClass(
		namespace,
		imports,
		`/** ${about} */
final readonly class ${name}
{
${constants}
    public function __construct(public ${type} $data) {}

    /** The event to give to the outbox. */
    public function toEvent(${parameters}): ${envelope}
    {
${guards}${before}        return $factory->make(${given});
    }

    /** What a received event says. Its data has passed the schema of the type. */
    public static function from(${envelope} $event): self
    {
        if ($event->type !== self::TYPE) {
            throw new ${invalid}('Expected an event of the type '.self::TYPE.'.');
        }

        return new self(${read});
    }
}
`,
	);
};

/** A handler of the receiver that gets the typed event. */
const writeHandler = (
	namespace: string,
	name: string,
	event: string,
): string => {
	const imports = createImports(namespace, name);
	const contract = imports.use(`${EVENTS}\\Receiver\\EventHandler`);
	const envelope = imports.use(`${EVENTS}\\CloudEvent`);
	// An event may be called like one of the two above.
	const typed = imports.use(`${namespace}\\${event}`);
	return phpClass(
		namespace,
		imports,
		`/**
 * Extend it and name the class in \`openapi-events.receiver.handlers\` under
 * \`${typed}::TYPE\`.
 */
abstract class ${name} implements ${contract}
{
    final public function handle(${envelope} $event): void
    {
        $this->on(${typed}::from($event), $event);
    }

    /** Events may arrive out of order: judge by \`$envelope->time\` and \`$envelope->subject\`. */
    abstract protected function on(${typed} $event, ${envelope} $envelope): void;
}
`,
	);
};

/** The map that the \`schemas\` setting of the events takes. */
const writeSchemaMap = (
	namespace: string,
	name: string,
	files: readonly (readonly [event: string, file: string])[],
): string => {
	const imports = createImports(namespace, name);
	const entries = files
		.map(
			([event, file]) =>
				`            ${event}::TYPE => dirname(__DIR__).${phpString(`/${file}`)},\n`,
		)
		.join("");
	return phpClass(
		namespace,
		imports,
		`/** For \`schemas\` in \`config/openapi-events.php\`. */
final class ${name}
{
    /** @return array<string, string> The schema file of the data of each event, by wire type. */
    public static function all(): array
    {
        return [
${entries}        ];
    }
}
`,
	);
};

/** For each event a typed class, a handler for the receiver and the schema of its data. */
export const buildEvents = (
	context: Context,
	model: ApiModel,
	root: string,
	schemaBase: string,
): EventFiles => {
	const { classes, options, registry, report } = context;
	const namespace = `${root}\\Events`;
	const events = model.events ?? [];
	const classFiles: [string, string][] = [];
	const schemas: [string, string][] = [];
	const map: [string, string][] = [];
	const taken = createNameSet(events.length > 0 ? ["SchemaMap"] : []);
	for (const event of events) {
		const { wireType } = event;
		let name = options.classNames?.[wireType] ?? className(event);
		if (isReserved(name)) {
			report(
				"reserved_name",
				`The event ${wireType} cannot be called ${name} in PHP.`,
				"Name it in `classNames` by its wire type.",
			);
			name = `${name}Event`;
		}
		const free = (base: string): boolean =>
			[base, `${base}Data`, `${base}Handler`].every((each) => !taken.has(each));
		if (!free(name)) {
			report(
				"name_clash",
				`The event ${wireType} and another one are both called ${name} in PHP.`,
				"Name one of them in `classNames` by its wire type.",
			);
			const wanted = name;
			for (let number = 2; !free(name); number += 1) {
				name = `${wanted}${number}`;
			}
		}
		taken.take(name);
		taken.take(`${name}Data`);
		taken.take(`${name}Handler`);

		// The wire carries the parsed data, which is what senders write and receivers read.
		const described = toRecord(event.data);
		if (allSchemas(described).some(hasForeignPattern)) {
			report(
				"unsupported_by_php",
				`${wireType}: a pattern uses syntax that PHP does not have.`,
				"Write the characters themselves, or `\\p{…}`.",
			);
		}
		const found = classes.typeOf(
			registry.add(described, "output", `${name}Data`),
			{ name: `${name}Data`, namespace, side: "response" },
		);
		// Only an object with named fields has a class; other objects stay as they are read.
		const data: FieldType = classes.fieldsOf(found.native)
			? { native: found.native, nullable: false }
			: { native: "stdClass", nullable: false };

		const stem = kebab(name.replace(new RegExp(`V${event.version}$`, "u"), ""));
		const file = `${FOLDER}/${stem}.v${Math.trunc(event.version)}.json`;
		const id = `${schemaBase}${file.slice("json-schemas/".length)}`;
		const webhook = model.webhooks?.find((each) => each.wireType === wireType);
		const about = [
			phpComment(event.description),
			...(webhook ? [`Webhook: ${phpComment(webhook.description)}`] : []),
		].join(" ");
		const full = `${namespace}\\${name}`;
		// A made-up base would send receivers an address that is nowhere.
		const dataSchema = options.schemaBase ? id : undefined;
		classFiles.push(
			[full, writeEvent(namespace, name, event, data, about, dataSchema)],
			[`${full}Handler`, writeHandler(namespace, `${name}Handler`, name)],
		);
		schemas.push([file, schemaFile(described, id)]);
		map.push([name, file]);
	}
	if (map.length > 0) {
		classFiles.push([
			`${namespace}\\SchemaMap`,
			writeSchemaMap(namespace, "SchemaMap", map),
		]);
	}
	return { classes: classFiles, schemas };
};

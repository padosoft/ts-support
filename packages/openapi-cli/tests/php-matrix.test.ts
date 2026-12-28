import { afterAll, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
	defineError,
	defineEvent,
	definePagination,
	defineRequest,
	defineResponse,
	type EndpointConfig,
} from "@padosoft/openapi";
import { buildApiModel } from "@padosoft/openapi/model";
import { openEnum } from "@padosoft/openapi/validation/zod";
import { z } from "zod";

import { laravelServerGenerator, phpClientGenerator } from "../src/index";
import { one, php, read204 } from "./php-cases";

/**
 * PHPStan at its highest level on the PHP of many small shapes, and one exchange of empty values.
 * It takes a while and needs `laravel-openapi` beside this repository, so it runs when asked:
 * `PHP_MATRIX=1 bun test tests/php-matrix.test.ts`
 */
const sibling = path.resolve(import.meta.dir, "../../../../laravel-openapi");
const enabled =
	process.env["PHP_MATRIX"] === "1" &&
	php !== null &&
	existsSync(path.join(sibling, "vendor/bin/phpstan"));

const root = await mkdtemp(path.join(tmpdir(), "openapi-matrix-"));

afterAll(async () => {
	await rm(root, { force: true, recursive: true });
});

const studly = (name: string) => name.charAt(0).toUpperCase() + name.slice(1);
const item = () => z.object({ a: z.string().optional() });
const words = () => z.record(z.string(), z.string());

const LEAVES: Readonly<Record<string, () => z.ZodType>> = {
	aString: () => z.string(),
	anInt: () => z.number().int(),
	aNumber: () => z.number(),
	aBool: () => z.boolean(),
	aLiteral: () => z.literal("x"),
	anEnum: () => z.enum(["x", "y"]),
	anOpen: () => openEnum(["x", "y"]),
	aDate: () => z.iso.datetime(),
	anObject: item,
	aRecord: words,
	aRecordOfObjects: () => z.record(z.string(), item()),
	aFreeRecord: () => z.record(z.string(), z.unknown()),
	anUnknown: () => z.unknown(),
	aScalarUnion: () => z.union([z.string(), z.number()]),
	aRecordUnion: () => z.union([z.string(), words()]),
	anObjectUnion: () => z.union([words(), item()]),
	aList: () => z.array(z.string()),
};

const WRAPS: Readonly<Record<string, (leaf: z.ZodType) => z.ZodType>> = {
	plain: (leaf) => leaf,
	nullable: (leaf) => leaf.nullable(),
	optional: (leaf) => leaf.optional(),
	both: (leaf) => leaf.nullable().optional(),
	list: (leaf) => z.array(leaf),
	listOfNullable: (leaf) => z.array(leaf.nullable()),
	record: (leaf) => z.record(z.string(), leaf),
	listOfList: (leaf) => z.array(z.array(leaf)),
	listOfRecord: (leaf) => z.array(z.record(z.string(), leaf)),
	recordOfList: (leaf) => z.record(z.string(), z.array(leaf).nullable()),
	optionalList: (leaf) => z.array(leaf).nullable().optional(),
	union: (leaf) => z.union([leaf, z.number()]),
};

const ok = (body: z.ZodType) => ({
	200: defineResponse({ body, description: "Ok." }),
});

const failure = (code: string, details: z.ZodType) =>
	defineError({
		code,
		description: code,
		details,
		resolution: "Try again.",
		status: 409,
	});

const endpoints: Record<string, ReturnType<typeof read204>> = {};
const add = (name: string, changes: Partial<EndpointConfig>) => {
	endpoints[name] = read204(`/${name}`, changes);
};
const send = (name: string, body: z.ZodType, changes: object = {}) =>
	add(name, {
		agent: { expose: false },
		method: "POST",
		request: defineRequest({ body }),
		responses: ok(body),
		...changes,
	});

for (const [leaf, make] of Object.entries(LEAVES)) {
	const fields = Object.fromEntries(
		Object.entries(WRAPS).map(([wrap, around]) => [wrap, around(make())]),
	);
	const all = z.object(fields);
	send(leaf, all, { errors: [failure(`bad_${leaf.toLowerCase()}`, all)] });
	// The same types as the whole body, answer and details.
	for (const [wrap, around] of Object.entries(WRAPS)) {
		if (!["optional", "both", "optionalList"].includes(wrap)) {
			send(`${leaf}${studly(wrap)}`, around(make()));
		}
	}
	add(`${leaf}Details`, {
		errors: [
			failure(`map_${leaf.toLowerCase()}`, z.record(z.string(), make())),
		],
	});
}

const CURSORS: Readonly<Record<string, z.ZodType>> = {
	required: z.string(),
	optional: z.string().optional(),
	nullable: z.string().nullable(),
};
for (const [kind, cursor] of Object.entries(CURSORS)) {
	for (const [shape, items] of Object.entries({
		strings: z.array(z.string()),
		records: z.array(words()),
		free: z.array(z.record(z.string(), z.unknown())),
		maybe: z.array(item().nullable()),
		absent: z.array(z.string()).optional(),
	})) {
		for (const [must, q] of Object.entries({
			must: z.string(),
			may: z.string().optional(),
		})) {
			add(`page${studly(kind)}${studly(shape)}${studly(must)}`, {
				pagination: definePagination({
					request: { cursor: "cursor", limit: "limit" },
					response: { items: "items", next: "next" },
					style: "cursor",
				}),
				request: defineRequest({
					query: z.object({
						cursor,
						limit: z.coerce.number<number>().optional(),
						q,
					}),
				}),
				responses: ok(z.object({ items, next: z.string().optional() })),
			});
		}
	}
}

const happened = (type: string, data: z.ZodType) =>
	defineEvent({
		data,
		description: "Happened.",
		source: "urn:matrix:{part}:{data}",
		type,
		version: 1,
	});

const tree = z.object({
	name: z.string(),
	get children() {
		return z.array(tree).optional();
	},
	get named() {
		return z.record(z.string(), tree).optional();
	},
});

/** An event for each shape of data, recursive and shared ones included. */
const events = [
	happened("matrix.shape.tree", tree),
	// Names of classes that the generated files import.
	happened("matrix.cloud.event", item()),
	happened("matrix.event.handler", item()),
	happened("matrix.invalid.argument_exception", item()),
	happened("matrix.event.factory", item()),
	happened("matrix.shape.map", words()),
	happened("matrix.shape.either", z.union([item(), words()])),
	happened("matrix.shape.shared", z.object({ one: tree, two: tree })),
	...Object.entries(LEAVES).map(([leaf, make]) =>
		happened(
			`matrix.leaf.${leaf.toLowerCase()}`,
			z.object(
				Object.fromEntries(
					Object.entries(WRAPS).map(([wrap, around]) => [wrap, around(make())]),
				),
			),
		),
	),
];

/** Every schema file of the events, given to the runtime that will check with it. */
const REGISTER = String.raw`<?php
require 'vendor/autoload.php';
spl_autoload_register(static function (string $class): void {
    if (str_starts_with($class, 'Matrix\\Server\\')) {
        require $GLOBALS['argv'][1].'/'.str_replace('\\', '/', substr($class, strlen('Matrix\\Server\\'))).'.php';
    }
});

$schemas = new Padosoft\OpenApi\Events\EventSchemas;
foreach (Matrix\Server\Events\SchemaMap::all() as $type => $file) {
    $schemas->register($type, $file);
    // Opis reads a schema when it first checks with it.
    $schemas->validate(new Padosoft\OpenApi\Events\CloudEvent('1', 'urn:a', $type, new stdClass));
    echo $type, "\n";
}
`;

const EMPTY = z.object({
	rows: z.array(words()),
	deep: z.record(z.string(), words()),
	grid: z.array(z.array(words())),
	either: z.union([words(), z.string()]),
	each: z.array(z.union([words(), z.string()])),
	named: z.array(z.record(z.string(), item())),
	none: z.array(z.string()),
});

test.skipIf(!enabled)(
	"PHPStan accepts every shape",
	async () => {
		const model = buildApiModel(one("things", endpoints, { events }));
		const folders: string[] = [];
		for (const [name, generator, namespace] of [
			["client", phpClientGenerator, "Matrix\\Client"],
			["server", laravelServerGenerator, "Matrix\\Server"],
		] as const) {
			for (const { content, path: file } of generator.generate(model, {
				namespace,
			})) {
				if (!file.startsWith("routes/")) {
					await Bun.write(path.join(root, name, file), content);
				}
			}
			folders.push(path.join(root, name));
		}
		// One process: on Windows, several race to write the cache of the framework.
		const config = path.join(root, "phpstan.neon");
		await Bun.write(
			config,
			`includes:
	- ${path.join(sibling, "phpstan.neon.dist").replaceAll("\\", "/")}
parameters:
	parallel:
		maximumNumberOfProcesses: 1
`,
		);
		const run = Bun.spawnSync(
			[
				php ?? "",
				"vendor/bin/phpstan",
				"analyse",
				"-c",
				config,
				...folders,
				"--memory-limit=1G",
				"--no-progress",
				"--error-format=raw",
			],
			{ cwd: sibling },
		);
		expect(run.stdout.toString().split("\n").slice(0, 60).join("\n")).toBe("");
		expect(run.exitCode, run.stderr.toString()).toBe(0);
		const script = path.join(root, "register.php");
		await Bun.write(script, REGISTER);
		const registered = Bun.spawnSync(
			[php ?? "", script, path.join(root, "server")],
			{ cwd: sibling },
		);
		const said = registered.stdout.toString() + registered.stderr.toString();
		expect(registered.exitCode, said).toBe(0);
		expect(said.trim().split("\n")).toHaveLength(events.length);
	},
	600_000,
);

/** Empty values wherever an empty PHP array could be a list or an object. */
const BLANK: z.infer<typeof EMPTY> = {
	deep: { a: {} },
	each: [{}, "x"],
	either: {},
	grid: [[{}]],
	named: [{ a: {} }],
	none: [],
	rows: [{}],
};

const ROOTS = { map: words(), rows: z.array(words()), whole: EMPTY };
const VALUES = { map: {}, rows: [{}], whole: BLANK };

/**
 * For each root: what the client sends, what the server makes of it in its handler, and what the
 * server answers. Arguments are the folders of both.
 */
const EXCHANGE = `<?php
require 'vendor/autoload.php';
spl_autoload_register(static function (string $class): void {
    foreach (['Matrix\\\\Client\\\\' => $GLOBALS['argv'][1], 'Matrix\\\\Server\\\\' => $GLOBALS['argv'][2]] as $prefix => $folder) {
        if (str_starts_with($class, $prefix)) {
            require $folder.'/'.str_replace('\\\\', '/', substr($class, strlen($prefix))).'.php';
        }
    }
});

use Illuminate\\Http\\Client\\Factory;
use Padosoft\\OpenApi\\Client\\Connection;
use Padosoft\\OpenApi\\Data\\Hydrator;
use Padosoft\\OpenApi\\Data\\MapOf;
use Padosoft\\OpenApi\\Data\\Serializer;

$sent = [];
$answers = json_decode(file_get_contents($argv[3]), false);
$http = new Factory;
$http->fake(function ($request) use (&$sent, $answers, $http) {
    $name = basename($request->url());
    $sent[$name] = $request->body();

    return $http->response(json_encode($answers->{$name}), 200);
});
$api = new Matrix\\Client\\CheckClient(new Connection('https://api.example', http: $http));
$result = [];

$api->things->map([]);
$api->things->rows([[]]);
$api->things->whole(new Matrix\\Client\\Things\\WholeThings\\WholeThingsBody(
    rows: [[]], deep: ['a' => []], grid: [[[]]], either: [], each: [[], 'x'],
    named: [['a' => new Matrix\\Client\\Things\\WholeThings\\WholeThingsBodyNamedItemItem]], none: [],
));

// The server reads what arrived, and answers with what it read.
$serializer = new Serializer;
$body = (new Hydrator)->hydrate(Matrix\\Server\\Things\\WholeThings\\WholeThingsBody::class, json_decode($sent['whole']));
$replies = [
    'map' => Matrix\\Server\\Things\\MapThings\\MapThingsReply::ok([]),
    'rows' => Matrix\\Server\\Things\\RowsThings\\RowsThingsReply::ok([[]]),
    'whole' => Matrix\\Server\\Things\\WholeThings\\WholeThingsReply::ok(
        (new Hydrator)->hydrate(Matrix\\Server\\Things\\WholeThings\\WholeThingsResponse::class, json_decode($sent['whole'])),
    ),
];
foreach ($replies as $name => $reply) {
    $result['sent'][$name] = json_decode($sent[$name]);
    $result['answered'][$name] = $serializer->toWire($reply->answer()->body);
}
$result['read'] = $serializer->toWire($body);
echo json_encode($result);
`;

test.skipIf(!enabled)(
	"empty objects arrive as objects, both ways",
	async () => {
		const api = one(
			"things",
			Object.fromEntries(
				Object.entries(ROOTS).map(([name, schema]) => [
					name,
					read204(`/${name}`, {
						agent: { expose: false },
						method: "POST",
						request: defineRequest({ body: schema }),
						responses: ok(schema),
					}),
				]),
			),
		);
		const model = buildApiModel(api);
		const folders: string[] = [];
		for (const [name, generator, namespace] of [
			["client", phpClientGenerator, "Matrix\\Client"],
			["server", laravelServerGenerator, "Matrix\\Server"],
		] as const) {
			const folder = path.join(root, "exchange", name);
			for (const { content, path: file } of generator.generate(model, {
				namespace,
			})) {
				await Bun.write(path.join(folder, file), content);
			}
			folders.push(folder);
		}
		const script = path.join(root, "exchange.php");
		const answers = path.join(root, "answers.json");
		await Bun.write(script, EXCHANGE);
		await Bun.write(answers, JSON.stringify(VALUES));
		const run = Bun.spawnSync([php ?? "", script, ...folders, answers], {
			cwd: sibling,
		});
		expect(run.exitCode, run.stdout.toString() + run.stderr.toString()).toBe(0);
		const seen = JSON.parse(run.stdout.toString());
		// The schemas are what the TypeScript side checks with.
		for (const [name, schema] of Object.entries(ROOTS)) {
			expect(schema.safeParse(seen.sent[name]).error, name).toBeUndefined();
			expect(schema.safeParse(seen.answered[name]).error, name).toBeUndefined();
		}
		expect(seen.sent).toEqual(VALUES);
		expect(seen.answered).toEqual(VALUES);
		expect(seen.read).toEqual(BLANK);
	},
	120_000,
);

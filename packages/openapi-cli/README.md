# @padosoft/openapi-cli

The `openapi` command for an API made with [`@padosoft/openapi`](../openapi). Development only. It runs on [Bun](https://bun.sh).

The package is not published yet.

## Start

```sh
openapi init --name Notes --case camelCase --server fetch --languages typescript
openapi generate
openapi check
```

`init` asks for what you leave out, when somebody can answer. It never overwrites a file. Install what it names. The status endpoint it writes is public. Every other endpoint answers 401 until `resolveActor` in `src/server.ts` names the caller.

## Commands

| Command                                                   | What it does                                                                         |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `openapi init [--name] [--case] [--server] [--languages]` | Writes the config and a first endpoint                                               |
| `openapi new group <group>`                               | Creates a group and adds it to the API                                               |
| `openapi new endpoint <group> <name>`                     | Creates an endpoint, its handler and, with `testFile`, its test                      |
| `openapi new event <name> <type>`                         | Creates an event, such as `noteSaved com.example.note.saved`, and adds it to the API |
| `openapi generate`                                        | Runs the generators                                                                  |
| `openapi check`                                           | Checks definitions, files, handlers and that generated code is current               |
| `openapi diff [--against <ref or file>]`                  | Lists changes since the release and fails on breaking ones                           |
| `openapi diff --write-baseline`                           | Saves the current model as the released one                                          |
| `openapi explain <code>`                                  | Explains a finding, with a wrong and a right example                                 |
| `openapi list [text]`                                     | Lists the endpoints and the events                                                   |
| `openapi mock [--port] [--host]`                          | Serves a fake API from the examples                                                  |

Every command takes `--json`. Exit codes: 0 fine, 1 errors found, 2 could not run. Warnings do not fail.

## Configure

`openapi.config.ts`, in the folder where the command runs:

```ts
import {
	agentGuide,
	defineConfig,
	document,
	typescriptClient,
} from "@padosoft/openapi-cli";

export default defineConfig({
	api: "./src/api.ts",
	baseline: "openapi/baseline.json",
	outputs: [
		typescriptClient({ dir: "client", name: "NotesClient" }),
		document({ file: "docs/openapi.json" }),
		agentGuide({ file: "AGENTS.md" }),
	],
	serverUrl: "/api/v1",
});
```

`api` is a file that exports the result of `defineApi` as `api` or `contract`.

| Field                         | Meaning                                                                                           |
| ----------------------------- | ------------------------------------------------------------------------------------------------- |
| `endpointsDir`, `handlersDir` | Default `src/endpoints` and `src/handlers`. `handlersDir: false` when handlers are not TypeScript |
| `eventsDir`                   | Default `src/events`                                                                              |
| `actions`                     | Path segments that are verbs on purpose, such as `archive`                                        |
| `languages`                   | `["php"]` turns on the check of rules PHP cannot run                                              |
| `adapters`                    | How to find custom rules of schema libraries other than Zod                                       |
| `converters`                  | JSON Schema for libraries without it                                                              |
| `testFile`                    | The test that `new endpoint` creates                                                              |

The older form, with `contract`, `clientDir`, `clientName` and `contractImport` in place of `api` and `outputs`, still works and writes the same bytes.

## Findings

```json
{
	"code": "missing_field_description",
	"severity": "error",
	"endpoint": "stories.create",
	"file": "src/endpoints/stories/create.endpoint.ts",
	"line": 14,
	"message": "The field body.angle has no description.",
	"fix": "Add .describe(\"...\") that says what the field means to the caller.",
	"docs": "openapi explain missing_field_description"
}
```

`file` and `line` are there when they can be found. The line is a best guess: the property in the endpoint file, or else its `defineEndpoint`.

A finding can be silenced only in the definition, with a reason: `allow: [{ code, reason }]` on an endpoint, a group or the API. An entry that silences nothing gives `unused_allow`.

Most rules added for safety, names and agents are errors when the API has `conventions`, and only warnings without them. Name case is checked only with conventions.

## Breaking changes

`diff` compares the current model with the file at `baseline`, or with that file at a git ref. A break is only a warning when the API has a new major version, when the released endpoint was `preview`, or when its released `sunset` date has passed. What it cannot judge is `cannot_compare`, which is an error. `allow` does not silence `diff`.

## Events

`check` reads every event of `events` and `webhooks`: the descriptions, the fields of `data`, the examples, and that `touches` names endpoints. An event has no `allow` of its own: silence a finding with `allow` on the API.

When an event names endpoints in `touches`, the TypeScript client gets `src/generated/invalidate-for.ts`. `invalidateFor(event.type)` gives the query keys that the event makes stale, each for `queryClient.invalidateQueries({ queryKey })`. `AGENTS.md` lists the events.

`diff` is stricter with events than with answers, because an older event may be retried for days. In `data`, only adding an optional field, adding a value to an `openEnum`, and changing descriptions or examples are compatible. A new required field, a tighter limit, a changed closed list of values, another `source`, and a removed event, version or webhook break: add a new version next to the old one.

## Generators

A generator turns the model into files. The built-in ones use only this:

```ts
import { createOutput, type Generator } from "@padosoft/openapi-cli";

const routes: Generator<{ file: string }> = {
	generate: (model, { file }) => [
		{
			content: model.endpoints.map(({ path }) => `${path}\n`).join(""),
			ownership: "generated",
			path: file,
		},
	],
	name: "routes",
	optionsSchema,
};

export const routesOutput = createOutput(
	routes,
	{ file: "routes.txt" },
	{ dir: "docs" },
);
```

- `generate` must be pure: no clock, no network, the same bytes on every system.
- Paths are relative to the output folder and cannot leave it.
- `generated` files are overwritten. `scaffold` files are written once and then belong to the project.
- Each output folder gets `.openapi-manifest.json`. Commit it: only files it records are ever deleted.
- Each file is written beside its place and then renamed, so a crash leaves no file half written. The set of files is not atomic: after a crash, run `openapi generate` again, and delete any `.tmp` file left behind.
- `check(model, options)` reports problems of one target. `language: "php"` turns on the opaque rule check.

## Laravel server

```ts
import { laravelServer } from "@padosoft/openapi-cli";

export default defineConfig({
	api: "./src/index.ts",
	outputs: [
		laravelServer({
			dir: "../platform",
			generatedDir: "generated",
			handlers: { dir: "app/Http/Api", namespace: "App\\Http\\Api" },
			namespace: "App\\Api",
		}),
	],
});
```

It writes the PHP that [`padosoft/laravel-openapi`](https://github.com/padosoft/laravel-openapi) serves: for each endpoint its facts, a handler interface, the input and the reply; shared data classes, errors, one route file for each group and the JSON Schema files. In the application, map the two namespaces in `openapi.handlers`, load the route files, and add the handlers folder to `phpunit.xml`.

With `handlers`, each endpoint also gets a handler class and a failing test, written once.

`If-Match` is compared with the revision of one record. The generator guesses it from the path (`/books/{book_id}/cover` is the `book` of `book_id`) and warns with `assumed_subject` until `subjects` names it.

| Option                    | For                                                                |
| ------------------------- | ------------------------------------------------------------------ |
| `dir`, `generatedDir`     | The output folder, and the folder of the generated code inside it  |
| `namespace`               | Namespace of the generated code                                    |
| `handlers`                | `dir`, `namespace` and `testCase` of the scaffolds                 |
| `subjects`                | The record of an endpoint, by id: `{ kind, parameter }` or `false` |
| `classNames`, `ruleNames` | Other PHP names for endpoints and server rules                     |
| `apiClass`, `schemaBase`  | The class of the API, and the start of every schema `$id`          |

`check` reports `unsupported_by_php`, `name_clash`, `reserved_name` and `unknown_subject`.

## PHP client

```ts
import { phpClient } from "@padosoft/openapi-cli";

outputs: [
	phpClient({ dir: "../connector/generated", namespace: "Padosoft\\Editorial\\Api" }),
],
```

It writes a client over Laravel's HTTP client: one class for each group, data classes for input and output, and a class with typed `details` for each declared error. It runs on `Padosoft\OpenApi\Client` of [`padosoft/laravel-openapi`](https://github.com/padosoft/laravel-openapi).

```php
$api = new LibraryClient(new Connection('https://api.example/v1', token: fn () => $token));

$book = $api->books->get(new GetBookParams('bok_1'));
$api->books->edit(new EditBookParams('bok_1'), new EditBookBody(subtitle: 'A novel'), $book->etag());

foreach ($api->books->list()->items() as $book) {
}

$result = $api->books->import(new ImportBooksBody($url))->wait();
```

It retries by itself, three tries by default, as the TypeScript client does when it is given the retry policy. It keeps one idempotency key for each call, and does not follow redirects. Options are `clientName` and `classNames`. An endpoint with a stream, a file, a cookie or an object in the query gets no method, and `check` says `unsupported_by_php`.

## For agents

The package ships `llms.txt` and two skills: `skills/add-endpoint` and `skills/change-endpoint`.

## Endpoint fields in the client

The generators read the API model. The TypeScript client writes each endpoint the way its fields ask:

- `idempotency`: the client makes the `Idempotency-Key`; give `idempotencyKey` to repeat one action safely.
- `concurrency`: `ifMatch` is a required option, also of the mutation.
- `pagination`: the call walks pages with `.items()` and `.pages()`, and `*PageQueries` holds the options of `useInfiniteQuery`.
- `operation`: `.wait()` gives the result, and `.waitForApproval()` too when agents need approval and `agentApproval` declares `follow`.
- `stream`: read it with `for await`. It has no query options.

`check` reports `unsupported_by_client` for a stream that is not a plain `GET`, and for a read with `concurrency`.

`openapi generate` writes nothing when a link leads out of an output folder, or when a file it would write exists, is not recorded in `.openapi-manifest.json` and was not generated by it. A generated `openapi.json` says so in `info.x-generated-by`; one that an earlier version wrote without it, and no manifest records, has to be deleted once.

## Use from code

`generateFiles`, `checkContract`, `checkFiles`, `runCheck`, `runDiff`, `compareModels`, `createGroup`, `createEndpoint` and `initProject` do the same work as the commands.

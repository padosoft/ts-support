# @padosoft/openapi-cli

## 0.1.0

### Minor Changes

- [#100](https://github.com/padosoft/ts-support/pull/100) [`643d8ff`](https://github.com/padosoft/ts-support/commit/643d8ff738b61753daf0159b72c1fd259a1a72c2) Thanks [@47PADO47](https://github.com/47PADO47)! - Add the API toolkit: `@padosoft/openapi` (definitions, server, client, OpenAPI document, MCP tools and mock) and `@padosoft/openapi-cli` (the `openapi` command).

  Includes: conventions (`defineConventions`); the versioned API model (`./model`); Zod helpers (`./validation/zod`, with `zod` as an optional peer); endpoint fields for idempotency, concurrency, operations, streams, pagination, actors, stability, deprecation and agent approval; new built-in errors, `instance` and JSON Pointers in problems; cursor and offset pagination with signed cursors; the server parts that enforce all of it; and the matching OpenAPI document, MCP tools and mock.

  Events and webhooks: `defineEvent`, `defineWebhook`, and `events` and `webhooks` in `defineApi`; `./events` with CloudEvents 1.0, RFC 9421 signatures (Ed25519 and HMAC) that match `padosoft/laravel-openapi`, a webhook receiver (which requires its own address and the allowed sources; with several senders each source belongs to one of them and names it) and sender (which requires `checkTarget`); and `webhooks` in the OpenAPI document.

  Who may call: `scopes` are now enforced by the server, not only documented. With `resolveActor`, every endpoint without `access: "public"` answers 401 to a caller who is not signed in and 403 to one that lacks a scope. A server with neither `resolveActor` nor `authorize` refuses to start unless every endpoint is `access: "public"`: add one of the two, mark open endpoints public, or set `allowAnyCaller: true` for a server that only this computer or a test can reach. Paths match exactly, with no empty or trailing segments. The policy is asked for every endpoint that is not public, so each of them lists 403. These 401 and 403 answers, and the errors that `idempotency`, `concurrency` and `stream` bring, are listed in the types of each endpoint and in the OpenAPI document.

  Definitions are strict: unknown keys, duplicate ids and paths, schema names OpenAPI refuses, and times without a zone are errors. The package root holds what a user needs; `./internal` is for this toolkit's tools and has no promise of stability.

  Laravel: `laravelServer()` writes the PHP server that `padosoft/laravel-openapi` runs, with scaffolds and failing tests. `phpClient()` writes a typed PHP client over Laravel's HTTP client.

### Patch Changes

- Updated dependencies [[`643d8ff`](https://github.com/padosoft/ts-support/commit/643d8ff738b61753daf0159b72c1fd259a1a72c2)]:
  - @padosoft/openapi@0.1.0

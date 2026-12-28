# @padosoft/openapi-client

## 1.2.0

### Minor Changes

- [#96](https://github.com/padosoft/ts-support/pull/96) [`c6651a4`](https://github.com/padosoft/ts-support/commit/c6651a443af31c8c14f06f9fc2c27adcd1bcf313) Thanks [@47PADO47](https://github.com/47PADO47)! - Fixes. Some of them change what runs or what a call returns, so read them before updating.
  - Error bodies in the Problem Details format (RFC 9457) without a `message` are no longer lost: the error message now contains them instead of `{"code":"UNKNOWN"}`. An overridden `createApiError` receives the body, with the response as `cause`.
  - Successful responses whose body is `false`, `0`, `null` or an empty text, and `2xx` responses without a body, no longer throw.
  - `eject()` now really stops `onRequest`, `onResponse` and `onError` middlewares. Code that called it without effect will now see the middleware stop.
  - Registering a middleware under the name and type of an earlier one now replaces it, instead of running both. One name with different types, such as `onRequest` and `onResponse`, keeps both, and `eject(name)` removes them all. Native middlewares created without a name all run, as before.
  - Callbacks given to `onRequest()`, `onResponse()`, `onError()` and `onResponseError()` are always added and all run. Before, only the latest `onResponseError()` callback ran. `eject("onRequest")` and the like remove one callback per call, the latest first.
  - `clone()` also copies an earlier middleware that shares its name with a later one of another type.
  - `clone()` keeps `configuration` (so a clone of a clone keeps its address and headers), passes the clone to shorthand callbacks, and copies every middleware.
  - `setClient(options)` now applies the registered middlewares to the new client.
  - `setClient(instance)` no longer reports the options of the previous client: `configuration` becomes `undefined`, and a later `clone()` no longer uses them.
  - `createMiddleware({ name: undefined })` uses the type as name.
  - Two type errors in the source of the package are fixed.

  Additions:
  - `ApiError`, a subclass of `Error` with `status`, `code`, `problem`, `response` and `is(code)`, thrown by default for HTTP errors. The message and `cause` are as before; the `name` of the error is now `ApiError`.
  - `safeFetchCall()`, which returns `{ ok, data, response }` or `{ ok, error }` instead of throwing.
  - `createInstance()`, which a subclass can override so that `clone()` returns its own class.
  - New constructor options `timeout`, `auth`, `dedupe`, `retry` and `policies`, all off by default, with the policies in `@padosoft/openapi-client/fetch`. Without them requests go out as before.
  - `pagesOf()` in `@padosoft/openapi-client/pages`, which walks a list paginated by cursor or offset.
  - `waitFor()` in `@padosoft/openapi-client/operations`, which follows a `202` with a `Location` until the work ends.

### Patch Changes

- Updated dependencies [[`f756e02`](https://github.com/padosoft/ts-support/commit/f756e0287f7b3099d8588a4e80bcc49a10dcd3da)]:
  - @padosoft/utilities@1.16.0

## 1.1.4

### Patch Changes

- [#90](https://github.com/padosoft/ts-support/pull/90) [`055a9c4`](https://github.com/padosoft/ts-support/commit/055a9c4888e6cd61b9c46b28bf909710b2c60aea) Thanks [@47PADO47](https://github.com/47PADO47)! - Upgrade dependencies to their latest versions, and fix request body types with `@asteasolutions/zod-to-openapi` 9.

## 1.1.3

### Patch Changes

- [`ee02fc3`](https://github.com/padosoft/ts-support/commit/ee02fc36490d06e88b694cae0f2f8e3a9da7aae1) Thanks [@47PADO47](https://github.com/47PADO47)! - chore: add jsdoc to public methods
  fix: make createMiddleware typesafety

## 1.1.2

### Patch Changes

- [`15b72a9`](https://github.com/padosoft/ts-support/commit/15b72a9224de36ca3c8b8f747bce1b0ff32c5591) Thanks [@47PADO47](https://github.com/47PADO47)! - - Add `tsdown.config.ts` to externalize `openapi-fetch` and `openapi-typescript-helpers` from the bundle and produce unbundled output with correct subpath exports
  - Fix `use()` method type: accept `ClientMiddleware<any, string, any>` to avoid contravariance errors when passing a specific-K middleware (e.g. `"onError"`) — the callback parameter union would widen K to `ClientMiddlewareType`, making the assignment incompatible

## 1.1.1

### Patch Changes

- [`be356d3`](https://github.com/padosoft/ts-support/commit/be356d3a82f8a2cafcd729069ac893eb645b40d8) Thanks [@47PADO47](https://github.com/47PADO47)! - fix: make client/options writable
  refactor: create setClient function
  refactor: make executeMiddlewaresOfType return this
  refactor: make protected fields accessible via getters

## 1.1.0

### Minor Changes

- [`16d214b`](https://github.com/padosoft/ts-support/commit/16d214b1164d23364853c1706757bc64449b46e1) Thanks [@47PADO47](https://github.com/47PADO47)! - feat: add clone function
  feat: add OpenApiClient options property

### Patch Changes

- Updated dependencies [[`0b337a7`](https://github.com/padosoft/ts-support/commit/0b337a7a1ce08de08546b9120be116f779312947)]:
  - @padosoft/utilities@1.9.1

## 1.0.1

### Patch Changes

- [#36](https://github.com/padosoft/ts-support/pull/36) [`340c2e5`](https://github.com/padosoft/ts-support/commit/340c2e549fd97a36918e53d612217533e4c626d6) Thanks [@47PADO47](https://github.com/47PADO47)! - Re-publish with properly resolved workspace dependencies (`workspace:^` → real semver) now that the CI pipeline uses `bun pm pack`.

- Updated dependencies [[`340c2e5`](https://github.com/padosoft/ts-support/commit/340c2e549fd97a36918e53d612217533e4c626d6)]:
  - @padosoft/utilities@1.5.1

## 1.0.0

### Major Changes

- [#20](https://github.com/padosoft/ts-support/pull/20) [`bde2c49`](https://github.com/padosoft/ts-support/commit/bde2c49dddb3e2246e5d3a960a49e14129fe397b) Thanks [@47PADO47](https://github.com/47PADO47)! - Rename `BaseApiService` to `OpenApiClient` and `DefaultPaths` to `OpenApiPaths`.

### Patch Changes

- Updated dependencies [[`d2d2d99`](https://github.com/padosoft/ts-support/commit/d2d2d9936618c54b6d3a918241efda208ae3bf46), [`eb9587d`](https://github.com/padosoft/ts-support/commit/eb9587d1ba7dbe867b37886fe240b43d105dc75b)]:
  - @padosoft/utilities@1.4.0

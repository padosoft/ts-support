---
"@padosoft/openapi-client": minor
---

Fixes. Some of them change what runs or what a call returns, so read them before updating.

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

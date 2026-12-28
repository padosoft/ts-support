# @padosoft/openapi-client

A typed base client for [openapi-fetch](https://openapi-ts.dev/openapi-fetch/) with middleware support, error handling, and a clean extension model.

## Installation

```bash
npm install @padosoft/openapi-client openapi-fetch openapi-typescript-helpers
```

## Generating typed paths

`OpenApiClient` is generic over a `Paths` type that describes your API surface. The easiest way to produce this type is with [openapi-typescript](https://openapi-ts.dev), which converts any OpenAPI 3.0/3.1 schema into TypeScript without requiring Java or a running server.

```bash
# From a local schema file
npx openapi-typescript ./path/to/schema.yaml -o ./src/api/schema.d.ts

# From a remote schema
npx openapi-typescript https://myapi.dev/api/v1/openapi.yaml -o ./src/api/schema.d.ts
```

Pass the generated type as the `Paths` generic when extending `OpenApiClient`:

```ts
import { OpenApiClient } from "@padosoft/openapi-client";
import type { paths } from "./src/api/schema.d.ts";

class MyApiClient extends OpenApiClient<paths> {
  getUser(id: string) {
    return this.wrapFetchCall(
      this.client.GET("/users/{id}", { params: { path: { id } } }),
    );
  }
}

const client = new MyApiClient({ baseUrl: "https://myapi.dev" });
const user = await client.getUser("123");
```

## Middleware

The client supports four middleware types that hook into different stages of the request lifecycle.

### Inline registration

For simple cases, use the shorthand methods directly on the client instance:

```ts
client.onRequest(({ request }) => {
  request.headers.set("Authorization", `Bearer ${getToken()}`);
});

client.onResponse(({ request, response }) => {
  console.log(`${request.method} ${response.status}`);
});

client.onError(({ request, error }) => {
  console.error("Network failure:", error);
});

client.onResponseError(({ response, error }) => {
  console.error(`${response.status}:`, error.message);
});
```

### `createMiddleware` — named, reusable middleware

`OpenApiClient.createMiddleware()` creates a named middleware object that can be registered with `client.use()` and later removed with `client.eject()`. The name also appears in devtools.

```ts
import {
  OpenApiClient,
  type ClientMiddlewareFunctionParameters,
} from "@padosoft/openapi-client";

const authMiddleware = OpenApiClient.createMiddleware({
  name: "auth-bearer",
  type: "onRequest",
  middleware: async ({ request }: ClientMiddlewareFunctionParameters<"onRequest">) => {
    const token = await getAuthToken();
    if (token) {
      request.headers.set("Authorization", `Bearer ${token}`);
    }
  },
});

client.use(authMiddleware);
```

#### Parameters

`createMiddleware` accepts a single `CreateClientMiddlewareOptions<K, N>` object:

| Field | Type | Required | Description |
|---|---|---|---|
| `type` | `ClientMiddlewareType` | yes | When the middleware fires (see table below) |
| `name` | `string` | no | Identifier. Defaults to `type` if omitted; unnamed native middlewares never replace each other |
| `middleware` | `(params) => ...` | yes | The callback function |

#### Middleware types

| Type | When it fires | Callback receives | Can return |
|---|---|---|---|
| `onRequest` | Before the fetch call | `{ request, schemaPath, params, options, id, client }` | `void`, modified `Request`, or `Response` (short-circuit) |
| `onResponse` | After a response (any status) | `{ request, response, schemaPath, params, options, id, client }` | `void` or modified `Response` |
| `onError` | On network error / abort | `{ request, error, schemaPath, params, options, id, client }` | `void`, `Error`, or `Response` (recovery) |
| `onResponseError` | On HTTP 4xx/5xx (custom, fired by `wrapFetchCall`) | `{ response, error, client }` | `void` |

Calling a shorthand twice adds a second callback and both run; a callback given to a shorthand is never replaced by a later registration.

`onRequest`, `onResponse`, and `onError` are native [openapi-fetch middleware](https://openapi-ts.dev/openapi-fetch/middleware-auth). `onResponseError` is a custom type fired internally by `wrapFetchCall()` when the response status is >= 400.

#### Typed `client` access

By default the `client` field in callback params is `unknown`. To access your client's methods and properties inside the middleware, annotate the callback parameter with `ClientMiddlewareFunctionParameters`:

```ts
import type { ClientMiddlewareFunctionParameters } from "@padosoft/openapi-client";

// Replace `MyApiClient` with your actual client class
type OnRequestParams = ClientMiddlewareFunctionParameters<"onRequest", MyApiClient>;

const loggingMiddleware = OpenApiClient.createMiddleware({
  name: "request-logger",
  type: "onRequest",
  middleware: async ({ request, schemaPath, client }: OnRequestParams) => {
    // `client` is typed as MyApiClient — full access to its public API
    const config = client.configuration;
    console.log(`[${config?.baseUrl}] ${request.method} ${schemaPath}`);
  },
});
```

#### Registration and removal

```ts
// Register
client.use(authMiddleware);

// Remove by name
client.eject("auth-bearer");
```

Calling `use()` with the name **and type** of an earlier middleware replaces it. The replacement runs where a new registration would: after the middlewares already registered. One name can hold several types, for example the `onRequest` and `onResponse` halves of `"auth"`, and `eject("auth")` removes all of them.

Callbacks given to `onRequest()`, `onResponse()`, `onError()` and `onResponseError()` are registered under the name of their type, but they are never replaced, so that registering one cannot remove another (an authentication header set in a constructor, for example). The same goes for native middlewares created without a `name`. `eject("onRequest")` removes one of these per call, the latest first.

#### Multiple middleware of the same type

Multiple middleware of the same type (e.g. two `onRequest` handlers) work fine as long as they have different names:

```ts
const corsMiddleware = OpenApiClient.createMiddleware({
  name: "cors-headers",
  type: "onRequest",
  middleware: async ({ request }) => {
    request.headers.set("X-Requested-With", "openapi-client");
  },
});

const authMiddleware = OpenApiClient.createMiddleware({
  name: "auth-bearer",
  type: "onRequest",
  middleware: async ({ request }) => {
    request.headers.set("Authorization", `Bearer ${getToken()}`);
  },
});

client.use(corsMiddleware);
client.use(authMiddleware); // both fire on every request
```

If `name` is omitted, it defaults to the `type`. Unnamed `onRequest`, `onResponse` and `onError` middlewares all run. An unnamed `onResponseError` one made with `createMiddleware` replaces the one before it, as in 1.1.4.

## Calling the API

`wrapFetchCall` returns the body of a successful (`2xx`) response, whatever its value: `false`, `0`, `null` and empty text included, and `undefined` when there is no body. For any other status it throws.

`safeFetchCall` does the same without throwing:

```ts
class MyApiClient extends OpenApiClient<paths> {
  async findUser(id: string) {
    const result = await this.safeFetchCall(
      this.client.GET("/users/{id}", { params: { path: { id } } }),
    );
    return result.ok ? result.data : undefined;
  }
}
```

It returns `{ ok: true, data, response }` or `{ ok: false, error }`. Network failures are returned too, and `onResponseError` middlewares fire as with `wrapFetchCall`.

## Errors

For an HTTP error response the default `createApiError` returns an `ApiError`, a subclass of `Error`:

| Member | Content |
|---|---|
| `message` | `API Error {status}: {json}` |
| `status` | The HTTP status code |
| `code` | The `code` of the body, or `"UNKNOWN"` when the body could not be read |
| `problem` | The error body, when it is an object |
| `response` | The `Response` |
| `is(code)` | Whether `code` is this one |

A body is read when it has a `message`, or when it is a [Problem Details](https://www.rfc-editor.org/rfc/rfc9457) body: served as `application/problem+json`, or having a `title` together with `detail`, `type` or `status`. For a Problem Details body without `message`, `cause` is the `Response`; so it is for an unreadable body.

```ts
import { ApiError } from "@padosoft/openapi-client";

try {
  await client.getUser("123");
} catch (error) {
  if (error instanceof ApiError && error.is("USER_NOT_FOUND")) return;
  throw error;
}
```

Override `createApiError(status, details)` to throw your own errors.

## Retries, auth, deduplication and time limits

All are off unless you ask for them. Without them, requests go out exactly as openapi-fetch sends them.

```ts
import { auth, dedupe, retry, timeout } from "@padosoft/openapi-client/fetch";

const client = new MyApiClient({
  baseUrl: "https://myapi.dev",
  timeout: timeout({ ms: 30_000 }),
  auth: auth({ getToken, refresh }),
  dedupe: dedupe(),
  retry: retry({ attempts: 3 }),
});
```

| Option | What it does |
|---|---|
| `timeout` | Limits the whole call, retries included, until the headers arrive. Fails with `TimeoutError` |
| `auth` | Adds `Authorization: Bearer`, and after a 401 refreshes once and sends the request again |
| `dedupe` | Identical `GET`s in flight share one request |
| `retry` | Tries again only when that cannot repeat the work: `POST` needs an `Idempotency-Key`, `PATCH` is retried after a 429 only |
| `policies` | Your own `{ name, wrap(next) }`, inside the four above: they see every attempt |

Good to know:

- A `fetch` of your own is inside the policies: every attempt goes through it.
- Middlewares are outside them: `onRequest` runs once for each call, not for each attempt, and `onResponse` and `onError` see only the final outcome. An `onRequest` that returns a `Response` skips the policies.
- `auth` leaves alone a request that already has an `Authorization` header, one set by a middleware included.
- A `fetch` given to a single call (`client.GET(path, { fetch })`) replaces the policies for that call.
- With policies, the `Request` is built again, so a custom `Request` class and unknown options of a call (such as `next` of Next.js) do not reach your `fetch`.
- `clone()` keeps the policies, each clone with its own state. `setClient(options)` uses the policies of the new options only, and `setClient(instance)` none.

## Paginated lists

`pagesOf` walks a `GET` that is paginated by cursor or by offset. The names it takes and the types it gives come from your paths.

```ts
import { pagesOf } from "@padosoft/openapi-client/pages";

class MyApiClient extends OpenApiClient<paths> {
  stories(signal?: AbortSignal) {
    return pagesOf(this, "/stories", {
      style: "cursor",
      cursor: "cursor", // query parameter
      next: "next_cursor", // field of a page
      items: "data", // array of a page
      init: { params: { query: { limit: 50 } } },
      signal,
    });
  }
}

for await (const story of client.stories().items()) console.log(story);
for await (const page of client.stories().pages()) console.log(page);
```

For offsets, use `{ style: "offset", offset: "offset", total: "total", items: "rows" }`. A walk ends after the last page. It throws when the server repeats a cursor, when the signal aborts, and for a failed page as `wrapFetchCall` does.

## Long work

`waitFor` follows a `202 Accepted` with a `Location` until the operation ends, and returns its result. It waits as long as `Retry-After` asks (2 seconds without it), and reads again after a passing failure. Reads go through your client, with its middlewares, headers and policies.

```ts
import { waitFor } from "@padosoft/openapi-client/operations";

class MyApiClient extends OpenApiClient<paths> {
  render(signal?: AbortSignal) {
    return waitFor(this, this.client.POST("/videos/render"), {
      onProgress: ({ status, progress }) => console.log(status, progress),
      signal, // stops the waiting, not the work
    });
  }
}
```

The operation is a body such as `{ object: "operation", id, status, progress?, result?, error? }`, with `status` one of `running`, `succeeded`, `failed` or `cancelled`. It throws `OperationFailedError` (an `ApiError`), `OperationCancelledError`, or `ApprovalRequiredError` when the answer is a proposal. A `Location` on another origin than the API is refused, because your credentials would go with the request. A client built from an openapi-fetch instance knows no address of its own, so it takes the origin of the answer.

## Cloning and replacing the client

`clone(options)` returns a client with the merged options and the same middlewares. The `client` passed to their callbacks is the clone. The result is a plain `OpenApiClient` unless your subclass overrides `createInstance`:

```ts
import type { Client } from "openapi-fetch";
import type { MediaType } from "openapi-typescript-helpers";

class MyApiClient extends OpenApiClient<paths> {
  protected override createInstance(client: Client<paths, MediaType>) {
    return new MyApiClient(client);
  }
}

// `clone()` is typed as the base class: assert your own.
const copy = client.clone() as unknown as MyApiClient;
```

Middlewares that the constructor of the new instance registers are removed before those of the original are copied, so none runs twice.

`setClient(options)` builds a new openapi-fetch client and registers the middlewares on it too. `setClient(instance)` uses the instance as it is: middlewares registered before stay on the previous client, and `configuration` becomes `undefined`.

## Sharing a client instance

Pass an existing `openapi-fetch` client to share it across multiple service classes:

```ts
import createClient from "openapi-fetch";
import type { paths } from "./schema.d.ts";

const shared = createClient<paths>({ baseUrl: "https://myapi.dev" });

const users = new UsersService(shared);
const posts = new PostsService(shared);
// middleware registered on `shared` fires for both
```

## For maintainers

The retries, auth, deduplication and time limits are the code of `packages/openapi/src/client/fetch`, which the build copies into this package. A fix there reaches users only with a release of this package too, so add a changeset for `@padosoft/openapi-client`.

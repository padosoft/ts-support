# @padosoft/cf-workers

Small helpers for Cloudflare Workers. No framework dependency: functions take a `Request`, `Headers`, a KV-like object or something with `waitUntil`, typed structurally, so a project keeps its own generated types.

## Installation

```bash
bun add @padosoft/cf-workers
```

With Hono, pass `c.req.raw` as the request, `c.env.<NAMESPACE>` as the store and `c.executionCtx` as the context.

## Configuration vars: `@padosoft/cf-workers/config`

Reads a var and keeps the usable part of a partly wrong one. Needs `zod`; schemas may come from `zod` or `zod/mini`. It is not exported from the package root, so the other modules do not import `zod`.

```ts
import { parseList, type Reader, readVar } from "@padosoft/cf-workers/config";
import { object, string } from "zod/mini";

const app = object({ id: string() });

const readApps: Reader<{ id: string }[]> = (raw, problems) =>
	parseList(app, raw, "APPS", problems);

const apps = readVar(readApps, env.APPS) ?? [];
```

- `check(schema, raw, path, problems)`: the parsed value, or `undefined`.
- `parseList(item, raw, path, problems)`: drops the entries that are invalid, or that the schema reads as `undefined`.
- `parseFields(fields, raw, path, problems)`: drops invalid and unknown fields; a dropped field is absent, not `undefined`.
- `readVar(read, raw, logger?)`: silently `undefined` for an absent var; otherwise one warning with all the problems.
- A problem names the path and the reason, never the value. Keys are part of the path, and a message you write on your own schema is logged as it is.
- Keep the bundle small: import functions from `zod/mini`. `{ z }` from `zod` brings in the whole library.
- `zod/mini` only says "Invalid input" until the app loads a locale: `config(en())`, with `config` from `zod/mini` and `en` from `zod/locales`. It changes `zod` globally, so the package leaves it to the app.

## Tokens: `@padosoft/cf-workers/auth`

```ts
import { isValidToken } from "@padosoft/cf-workers/auth";

if (!isValidToken(request.headers.get("X-Purge-Token"), env.PURGE_TOKEN, { minLength: 32 })) {
	return new Response(null, { status: 401 });
}
```

While the secret is unset or empty, every token is rejected. The comparison does not return early, and tokens over `maxLength` (256) are rejected.

## Client IP: `@padosoft/cf-workers/client-ip`

- `clientIp(request)`: `CF-Connecting-IP`, or `null`. Never a header the client can set.
- `forwardClientIp(headers, "X-App-Client-IP", request)`: removes any incoming value of that header and sets the visitor's IP. The origin should trust it only if it accepts traffic from Cloudflare alone.

## Forwarding: `@padosoft/cf-workers/headers`

`withoutHeaders(request.headers, ["X-Purge-Token"])` returns a copy without the headers meant for the Worker.

## Background work: `@padosoft/cf-workers/background`

```ts
runInBackground(c.executionCtx, "cache write", () => env.CACHE.put(key, value));
```

The failure is logged, never thrown. It logs through the shared `@padosoft/logger` logger, or the console while that one has no transport; pass your own logger as the fourth argument.

## Cache rules: `@padosoft/cf-workers/cache`

- `isCacheableResponse(request, response)`: a successful, complete answer to a `GET`, without `Set-Cookie`, not varying on `*`, `Cookie` or `Authorization`, and not forbidden by `Cache-Control`, `CDN-Cache-Control`, `Cloudflare-CDN-Cache-Control` or `Surrogate-Control`; for a request with `Authorization`, only if `Cache-Control` says `public` or `s-maxage`. A body that depends on the visitor without saying so cannot be detected.
- `isSharedCacheAllowed(cacheControl)`: whether the value declares the response storable by a shared cache.
- `parseCacheControl(value)`, `stripSharedCacheHeaders(headers)`, `enforcePrivateNoStore(headers)`.

## Bots: `@padosoft/cf-workers/bot`

```ts
const { suspected, verified, score, reason } = botSignals(request, {
	scoreThreshold: 30,
});
```

- A missing score is unknown, not low. A bot Cloudflare verified is never suspected.
- `scoreHeader` is read only when you name it: use it only if a zone rule sets that header and overwrites what the client sent.
- The user agent counts only with `userAgent: true`. `reason: "user-agent"` just means that the client calls itself a bot: without Cloudflare's verification search crawlers match too, so do not block on it alone.

## Stale-while-revalidate: `@padosoft/cf-workers/kv-swr`

```ts
const page = await withSwr({
	kv: env.CACHE,
	ctx: c.executionCtx,
	key: `v1:page:${slug}`,
	softTtlSeconds: 300,
	load: async () => {
		const response = await fetch(url);
		if (response.status === 404 || response.status === 410) return null;
		if (!response.ok) throw new UpstreamFailureError("page", response.status);
		return response.json();
	},
});
```

- `load` returns `null` only for "not found". Every failure throws: on a miss it reaches the caller, who answers `503`; during a refresh the stale value is kept.
- Concurrent misses on a key share one load within the isolate. If it takes over `waiterDeadlineMs` (8 s) or fails with something other than an `UpstreamFailureError`, the waiters share one retry; a request that outlasts that one too loads on its own.
- Writes happen in the background.
- Stored value: `{"_swr":1,"d":<data>,"s":<stale from, unix seconds>}`, expiring on KV after `hardTtlSeconds` (one day). Other JSON found under a key counts as fresh.

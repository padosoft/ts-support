# @padosoft/openapi

Define an HTTP API once. The server types, validation, client, OpenAPI document, mocks and agent tools come from that definition.

- **No fixed schema library.** Anything with [Standard Schema](https://standardschema.dev) validation and JSON Schema output works. Tests use Zod and Valibot.
- **No fixed server or runtime.** It uses only web `Request` and `Response`. The same tests run on Bun, Node, Cloudflare Workers and a browser.
- **Small client.** Under 3 KB compressed, without any schema library. A test fails if it grows.

The package is not published yet.

## Define

```ts
const noteSchema = z.object({
	id: z.string().meta({ description: "Id of the note." }),
	text: z.string().meta({ description: "Text of the note." }),
});

const noteNotFound = defineError({
	code: "noteNotFound",
	description: "The note does not exist.",
	resolution: "List the notes and use one of their ids.",
	status: 404,
});

const getNote = defineEndpoint({
	// Anyone may read a note; without this, the caller must be signed in.
	access: "public",
	agent: { effect: "read", expose: true },
	description: "Returns one note. Use it when you already have its id.",
	errors: [noteNotFound],
	method: "GET",
	path: "/{id}",
	request: defineRequest({ params: z.object({ id: z.string() }) }),
	responses: {
		200: defineResponse({
			body: noteSchema,
			description: "The note.",
			examples: [
				defineExample(noteSchema, {
					name: "A note",
					value: { id: "a", text: "Hello" },
				}),
			],
		}),
	},
	summary: "Get a note",
});

const noteEndpoints = defineEndpointGroup({
	description: "Short texts.",
	endpoints: { get: getNote },
	id: "notes",
	path: "/notes",
	title: "Notes",
});

export const contract = defineApi({
	description: "Keeps notes.",
	groups: [noteEndpoints],
	title: "Notes",
	version: "1",
});
```

A list that returns pages says so with `definePagination`, which names the shared fields once. `openapi check` then makes sure that the query and the response really have them, and OpenAPI shows them as `x-pagination`. Pass it to an endpoint as `pagination`.

## Read the types back

```ts
type GetNote = EndpointInfo<typeof noteEndpoints, "get">;

export type Params = GetNote["request"]["params"];
export type Note = GetNote["response"][200]["body"];
export type Missing = GetNote["error"]["noteNotFound"]["body"];
```

It also works on one endpoint, or on the whole API with an id such as `"notes.get"`. `getEndpointInfo` returns the same information at runtime.

## Serve

```ts
interface Context {
	readonly notes: ReadonlyMap<string, string>;
}

const api = createImplementer<Context>()(contract);

const getNoteHandler = api.handler(
	"notes.get",
	({ context, fail, input, reply }) => {
		const { id } = input.params;
		const text = context.notes.get(id);
		return text === undefined ? fail("noteNotFound") : reply(200, { id, text });
	},
);

export const server = implement(contract, [getNoteHandler], {
	createContext: () => ({ notes: new Map([["a", "Hello"]]) }),
	onError: (error) => {
		throw error;
	},
});
```

`reply` takes what the response schema accepts; the server validates it and sends the parsed value. `implement` fails to compile when a handler is missing. `server.fetch(request)` answers a request; `mountOnHono(app, server)` from `@padosoft/openapi/server/hono` adds it to a Hono app.

## Events and webhooks

**Deliveries are at least once and may arrive out of order.** The receiver ignores repeats for you, but it cannot put events in order: look at `event.time` and `event.subject` before you overwrite anything with what an event says.

Events are CloudEvents 1.0 in JSON. Webhooks are signed with HTTP Message Signatures (RFC 9421) over a `Content-Digest` (RFC 9530), with Ed25519 or `hmac-sha256`, in the same way as `padosoft/laravel-openapi`. Everything is in `@padosoft/openapi/events`, except the two definitions.

### Define

The wire type is `type` with `.v<version>` added. Adding an optional field keeps the version; any other change is a new one, defined next to the old one. List events that are not webhooks in `events`. The OpenAPI document made from a definition has the webhooks in `webhooks`.

```ts
const noteData = z.object({ id: z.string(), title: z.string() });

export const noteSaved = defineEvent({
	data: noteData,
	description: "A note was saved.",
	examples: [
		defineExample(noteData, {
			name: "A note",
			value: { id: "a", title: "Hello" },
		}),
	],
	source: "urn:example:notes:{workspace}",
	touches: ["notes.list"],
	type: "com.example.note.saved",
	version: 1,
});

export const noteSavedHook = defineWebhook({
	description: "Sent to your address when a note is saved.",
	event: noteSaved,
});

export const eventApi = defineApi({
	description: "Keeps notes.",
	groups: [],
	title: "Notes",
	version: "1",
	webhooks: [noteSavedHook],
});
```

### Send

`createEvent` validates the data and fills the envelope. In a handler, use `create` from its arguments instead: it keeps the correlation and raises `hopcount`, which stops loops above 8. Save events with your change in an outbox: `Outbox` is only an interface here, with no store and no implementation. `append` takes the events, their scope (`{ tenant }`, or `"global"` written out) and your transaction. **Sending an event only to the endpoints of its own scope is your application's task**: `deliverEvent` sends to the address you give it. Then call `deliverEvent` for each delivery that is due and save the `state` it returns. The result and `state` are plain JSON, with times as ISO 8601 text; a `state` that is not usable is refused before anything is sent.

```ts
export const sendNote = async (
	privateKey: string,
	call: (request: Request) => Promise<Response>,
): Promise<DeliveryResult> => {
	const event = await createEvent(noteSaved, {
		data: { id: "a", title: "Hello" },
		params: { workspace: "home" },
		subject: "a",
	});

	return await deliverEvent({
		// Refuse private, loopback and link-local addresses here.
		checkTarget: (url) => url.hostname === "hooks.example.com",
		event,
		fetch: call,
		signer: await createEd25519Signer("2026-12", privateKey),
		url: "https://hooks.example.com/notes",
	});
};
```

| Answer                      | `outcome`                   | Next attempt                                                                 |
| --------------------------- | --------------------------- | ---------------------------------------------------------------------------- |
| 2xx                         | `delivered`                 | none                                                                         |
| 410                         | `gone`                      | none; `disableEndpoint` is true: disable the address and tell its owner      |
| 429, 503                    | `throttled`                 | after `Retry-After` (at least 5 seconds), otherwise by the schedule          |
| 401                         | `unauthorized`              | by the schedule, for 24 hours; another answer starts them again              |
| other 4xx, 3xx              | `rejected`                  | by the schedule, 4 attempts in all                                           |
| 5xx, timeout, no connection | `server_error`, `no_answer` | after 1, 5 and 15 minutes, 1, 3 and 6 hours, then every 12 hours, for 3 days |

The URL is written in one form before it is signed and sent (`canonicalWebhookUrl`): `https` only, scheme and host in lower case, no default port, no user info or fragment. Redirects are not followed.

#### Addresses typed by customers

**The sender does not protect you against an address that points into your internal network** (server-side request forgery). Runtimes differ in what they let code see and control, so you must check, in `checkTarget`, which is required. If you know the hosts you send to, allow only those. Where customers type any address, what you can do depends on the runtime. In every case, a `fetch` of your own must not follow redirects: the sender asks for that with `redirect: "manual"`.

**Node and Bun.** Check where the connection goes, not before it: a name can change its answer in between. The global `fetch` cannot do this, so give one built on `node:https`, which follows no redirect. It asks `lookup` for the address it then connects to, except when the URL already holds an address, which `checkTarget` therefore refuses:

```ts
import { lookup } from "node:dns";
import { request as httpsRequest } from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";

// From the IANA special-purpose registries, plus the platform address of Azure.
const refused = new BlockList();
for (const block of [
	"0.0.0.0/8 10.0.0.0/8 100.64.0.0/10 127.0.0.0/8 169.254.0.0/16",
	"172.16.0.0/12 192.0.0.0/24 192.0.2.0/24 192.31.196.0/24",
	"192.52.193.0/24 192.88.99.0/24 192.168.0.0/16 192.175.48.0/24",
	"198.18.0.0/15 198.51.100.0/24 203.0.113.0/24 224.0.0.0/4 240.0.0.0/4",
	"168.63.129.16/32 2001::/23 2001:db8::/32 2002::/16",
	"2620:4f:8000::/48 3fff::/20",
].flatMap((line) => line.split(" "))) {
	const [address = "", bits] = block.split("/");
	refused.addSubnet(
		address,
		Number(bits),
		isIP(address) === 6 ? "ipv6" : "ipv4",
	);
}
// Every other IPv6 address that is public is in this block.
const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");

export const isPublicAddress = (address: string): boolean =>
	isIP(address) === 4
		? !refused.check(address)
		: globalV6.check(address, "ipv6") && !refused.check(address, "ipv6");

// The connection asks this, so the address checked is the address used.
const publicLookup: LookupFunction = (hostname, options, callback) => {
	lookup(hostname, { ...options, all: true }, (error, found) => {
		const [first] = error ? [] : found;
		if (!first || !found.every(({ address }) => isPublicAddress(address))) {
			callback(error ?? new Error("The address is not public."), "", 4);
		} else if (options.all) {
			callback(null, found);
		} else {
			callback(null, first.address, first.family);
		}
	});
};

/** A `fetch` for sending: public addresses only, and no redirect followed. */
export const publicFetch = async (request: Request): Promise<Response> => {
	const body = new Uint8Array(await request.arrayBuffer());

	return await new Promise((resolve, reject) => {
		const sent = httpsRequest(
			request.url,
			{
				agent: false,
				headers: Object.fromEntries(request.headers),
				lookup: publicLookup,
				method: request.method,
				signal: request.signal,
			},
			(answer) => {
				const { statusCode = 502 } = answer;
				const retryAfter = answer.headers["retry-after"];
				// The body is not needed, and could be endless.
				answer.destroy();
				resolve(
					new Response(null, {
						headers: retryAfter ? { "retry-after": retryAfter } : {},
						status: statusCode >= 200 && statusCode <= 599 ? statusCode : 502,
					}),
				);
			},
		);
		sent.on("error", reject);
		sent.end(body);
	});
};

// An address written as numbers is connected to without any lookup.
export const checkNodeTarget = (url: URL): boolean =>
	!url.hostname.startsWith("[") && isIP(url.hostname) === 0;
```

Pass both: `deliverEvent({ checkTarget: checkNodeTarget, fetch: publicFetch, event, signer, url })`.

**Cloudflare Workers.** You can neither resolve a name nor choose the address, so this check cannot see where a name leads:

```ts
// A Worker cannot resolve a name or choose the address it connects to.
const OWN = ["example.com"];

export const checkWorkerTarget = ({ hostname, port }: URL): boolean =>
	port === "" &&
	hostname.includes(".") &&
	// No address written as numbers, and no name for inside use.
	!/^\[|^[0-9.]+$|\.(?:internal|local|localhost|home\.arpa)$/u.test(hostname) &&
	!OWN.some((own) => hostname === own || hostname.endsWith(`.${own}`));
```

Pass it with `fetch: (request) => fetch(request)`, and send from a Worker that has no private network bindings, or through a proxy that checks the address it connects to. Put your own domains in `OWN`.

**Browsers and React Native.** Do not send webhooks: a secret or private key does not belong there.

### Receive

`createWebhookReceiver` gives a function from `Request` to `Response`. It needs one handler for each event.

```ts
export const titles: string[] = [];

export const receive = createWebhookReceiver({
	events: [noteSaved],
	handlers: {
		"com.example.note.saved.v1": ({ event, transaction }) => {
			transaction.onCommit(() => titles.push(event.data.title));
		},
	},
	// For tests. In production, an inbox on your database.
	inbox: createMemoryInbox(),
	// Your own public address, as the sender calls it.
	url: "https://app.example/webhooks",
	keys: createRemoteKeySet({
		url: "https://notes.example/.well-known/jwks.json",
	}),
	allowedSources: ["urn:example:notes:home"],
	onError: (error) => {
		throw error;
	},
});
```

In order: a body over the limit (1 MiB) gets 413; the signature is checked (with several senders, after the source that names the sender is read), and every failure is the same 401 (with `WWW-Authenticate: Signature`) with the reason only in `onRejected`; then a content type that is not CloudEvents JSON gets 415, and anything else wrong in the content 422, and nothing of a batch is processed; then each event runs in its own transaction. A repeated delivery answers 204 and does nothing. A handler that throws gives 500 and leaves no trace.

- **Inbox.** `transaction` runs the work and `claim` records `sender`, `source` and `id` inside it, so both are saved or neither is. Use a unique index on the three columns, and do the work with the `transaction` the handler gets. What a transaction cannot undo, such as a mail, must be queued to run after it. `createMemoryInbox` is for tests only.
- **Unknown fields** in `data` are dropped and reported to `onUnknownFields`, never refused, so a newer sender can talk to you. A type that is not listed in `events` is reported to `onUnhandled` and recorded as received.
- **`url` is required: the address your senders call.** A signature covers it, and the receiver never takes it from the request, whose `Host` the caller chooses: otherwise a delivery made for someone else could be replayed to you. Give a list where senders know you by more than one address. Keep webhook URLs plain: dot segments, or `'` in a query, are rewritten before signing.
  - On **Workers**, write the public address (the custom domain, and `workers.dev` only if a sender uses it), for example from a variable of each environment.
  - Behind a **proxy** (Node or Bun), write the address outside, `https://app.example/webhooks`, not the one the process listens on.
  - A **preview** deployment has its own address: put it in that environment's variable. Never build `url` from the request or from a forwarded header.
  - With a list, the handler gets the signed one as `address`. Decide by it, for example which tenant is meant, never by `request.url`: a delivery for one path of the list can be sent to another.
- **`allowedSources` is required**: the `source` values the sender may use, or `"any"` written out.
- **Several senders** share a receiver through `senders`, in place of `keys` and `allowedSources`. Each has its own keys (or `verifier`), sources and event types. At one address **each `source` belongs to exactly one sender**: the receiver reads the source from the body, asks that sender's keys only, and checks the signature over the same bytes. So no sender is taken for another, even if both have one key, and a slow key host delays only its own sender. It refuses to start when two senders name one source, or one allows `"any"`. An unknown source, a body that cannot be read and a batch with sources of several senders get the same 401 as a wrong signature, with the reason in `onRejected` (`source_unknown`, `body_unreadable`, `sources_of_several_senders`). Events travel in the body only: the binary mode of CloudEvents, with `ce-` headers, is not supported. The inbox remembers which sender an event came from. A receiver with one sender records it as `default`: keep that name for it when you add a second.

```ts
export const receiveFromBoth = (billing: KeyResolver, mail: KeyResolver) =>
	createWebhookReceiver({
		events: [noteSaved],
		handlers: { "com.example.note.saved.v1": () => undefined },
		inbox: createMemoryInbox(),
		onError: () => undefined,
		senders: {
			billing: {
				allowedSources: ["urn:example:billing"],
				keys: billing,
				types: ["com.example.note.saved.v1"],
			},
			mail: {
				allowedSources: ["urn:example:mail"],
				keys: mail,
				types: [],
			},
		},
		url: "https://app.example/webhooks",
	});
```

### Keys

`createEd25519Signer(keyId, d)` signs; receivers need only the public key: publish `toPublicJwkSet([await createEd25519Key(keyId, x)])`. `createRemoteKeySet` reads such a set, which is fresh for an hour, and fetches again for an unknown key id at most once a minute. While it fetches, or when the host cannot be reached, known keys stay valid for up to 24 hours; a removed key stops at the next successful fetch. A set that holds an HMAC secret is refused whole. To rotate, publish the next key beside the current one, wait an hour, sign with it, and remove the old one a few minutes later. `createHmacKey` is for receivers that cannot do Ed25519.

### Runtimes

Signing uses Web Crypto only. The tests run it with Ed25519 on Bun, Node, Cloudflare Workers and Edge (Chromium). Browsers have `crypto.subtle` only on `https` and `localhost`, and older ones have no Ed25519. **React Native has no Web Crypto of its own** (checked in 0.89): it needs a polyfill that includes Ed25519, or you sign and verify on a server. Where the runtime is not known, ask `supportsEd25519()` at start; without it, key functions throw `CryptoUnsupportedError`.

## Conventions

Codes are camelCase and issue paths are dotted unless an API says otherwise, once:

```ts
export const conventions = defineConventions({
	codeCase: "snake_case",
	errorTypeBase: "https://docs.example/errors",
	fieldCase: "snake_case",
	pagination: cursorPages,
	unknownFields: "reject",
});
```

Pass it to `defineApi` as `conventions`. `codeCase` changes the built-in codes (`validationFailed` becomes `validation_failed`); your own codes are sent as you write them. `unknownFields: "reject"` answers 422 to fields that the query or body schema does not name. `fieldCase`, `pagination` and `scopes` are read by checks and generators.

At most 20 unknown fields are named for the query and for the body. A field is unknown when no branch that fits the value declares it. A branch of a union fits when the value meets its types, required fields, constants, enums and allowed record keys at every level (query values are compared as text); a part that converts its input, such as `z.coerce` or `z.preprocess`, fits any value there, and where no branch fits, all count. Under a converting part only a value of the converted shape can be judged: with `z.preprocess((v) => (Array.isArray(v) ? v[0] : v), object)`, the fields of `[{...}]` are not looked at, so do not rely on this check there. An open branch that fits, such as a loose object or a record, takes every field. A value that would take too long to check answers 422 with the issue `too_complex`, so that nothing passes unchecked: a body of 1 MB passes under about 20 branches, and dozens more can be too much. Lower the largest JSON body (the `maxJsonBytes` option of `implement`, 1 MB unless set) or the length of the list for such schemas.

## Endpoint fields

| Field                                                | Effect                                                                                                                                                                                    |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `idempotency: "required" \| "optional"`              | A repeated request with the same `Idempotency-Key` gets the saved answer and does not act again                                                                                           |
| `concurrency: "if_match"`                            | `If-Match` is required (428) and a stale one refused (412). A success response must declare an `etag` header, except for `DELETE`                                                         |
| `operation: defineOperation({ result, progress })`   | Answers 202 with an operation, `Location` and `Retry-After`                                                                                                                               |
| `stream: defineStream({ events })`                   | Answers with Server-Sent Events. Every event needs an `id`. Adds error 410 `positionExpired`: the handler gets `lastEventId` and calls `fail` when it no longer keeps the events after it |
| `pagination`                                         | With cursor pages, the server adds `Link: …; rel="next"`                                                                                                                                  |
| `actors`                                             | Only these kinds of caller: `person`, `service`, `agent`                                                                                                                                  |
| `stability: "preview"`                               | Marked in the model and in OpenAPI                                                                                                                                                        |
| `deprecated: { since, sunset, replacement, reason }` | `Deprecation` and `Sunset` headers. A plain string still works                                                                                                                            |

`stream`, `operation` and `pagination` exclude each other. `agent: { expose: false }` answers 403 to a caller known to be an agent. A writing endpoint can say what it does in `describe`, with JSON Pointers into the input:

```ts
const create = defineEndpoint({
	agent: {
		describe: "Add the note {/body/text}",
		effect: "write",
		expose: true,
	},
	description: "Adds a note.",
	idempotency: "required",
	method: "POST",
	path: "/",
	request: defineRequest({
		body: z.object({ text: z.string().min(1) }),
	}),
	responses: { 201: defineResponse({ body: note, description: "The note." }) },
	summary: "Add a note",
});
```

With `agentApproval: defineAgentApproval({ body })` on the API, every endpoint that agents may use to write can also answer 202 with that proposal. A policy that holds an action (`decision: "ask"`) gives the `proposal` and its `location`, which is sent as `Location`. To let a client wait for the decision, add `follow: { status, pending, approved, operation }`: the name of the proposal's status field, its values for waiting and approved, and the field with the address of the operation once approved.

The client sends an idempotency key by itself, takes `ifMatch`, walks the pages of a list, waits for an operation or an approval, and reads streams with `for await`: see [`@padosoft/openapi-cli`](../openapi-cli), which writes it.

## Who may call

| On the server    | What happens                                                                                                                                                                                             |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `resolveActor`   | Every endpoint without `access: "public"` answers 401 to a caller who is not signed in, and 403 to one that lacks a scope, naming the missing ones. An `Actor` without `scopes` holds none               |
| `authorize` only | The application checks the caller and the `scopes` itself                                                                                                                                                |
| neither          | `implement` refuses to start unless every endpoint is `access: "public"`. `allowAnyCaller: true` starts it anyway, with nothing enforced: only for a server that this computer or a test alone can reach |

`access: "public"` opens an endpoint, for example to sign in: it takes no `scopes`, `actors`, `idempotency`, `concurrency` or agent that writes, and OpenAPI says `security: []`. A caller may still be known there, and `agent: { expose: false }` still refuses agents. With `securitySchemes` on `implement`, as given to `createOpenApiDocument`, a bearer or OAuth scheme adds `WWW-Authenticate` to 401 and 403 (RFC 6750).

The MCP tools call your API, so the same checks apply to them. But nothing marks such a call as an agent's, and `expose: false` and `actors` depend on that mark. `call` receives a request without credentials, so it must do two things: copy the credentials it wants from `original` (usually `authorization`), and let `resolveActor` recognise the call as an agent's. The safest way is to give agents tokens of their own, which `resolveActor` reads as type `agent`: it then also holds when an agent calls the API directly. When agents sign in with a person's token and `call` runs your server in the same process, add the request to a `WeakSet` in `call` before `server.fetch(request)`, and answer `agent` in `resolveActor` for the requests in that set. Do not trust a header that any caller can leave out. Tools hidden by `isVisible` or not exposed cannot be called by name, but `isVisible` only hides: the API is what refuses.

The OpenAPI document and the types of errors say the same as the server, from the definition alone: 401 for every endpoint that is not public, and 403 for them too, because the policy is asked for every one of them (and for no public one), and for a public endpoint that keeps agents out. Give `createOpenApiDocument` your `securitySchemes`; without them it lists a scheme `signIn` (credentials in `Authorization`, the way not stated), so that a protected endpoint never looks open.

### Requests

- Paths match exactly: `/notes/1/`, `//notes/1` and `/notes//1` answer 404, so that a guard of your application on `/notes/:id` cannot be passed by. With Hono, what Hono matched to no endpoint answers 404 or 405.
- `HEAD` answers as `GET` does, without the body. A stream answers 405.
- A JSON body nested more than 64 levels deep answers 422 with the issue `too_deep`.

With `idempotency`, a key stands for the same request only when the method, path, query, body, `If-Match` and every declared header and cookie are equal, so a header or cookie schema there has to name its fields. Every answer of a handler below 500 is saved and replayed, except 401, 403, 408, 425 and 429. So a handler that answers another 4xx after it changed something makes that answer final: the same key never runs it again, and the change stays. Answer 4xx before you change anything, or undo the change in the same transaction. A handler that answers one of those five, or 5xx, runs again on the retry, so it must have changed nothing.

## Server parts

`implement` takes these options. It fails at start when an endpoint needs one that is missing.

| Option             | Needed for                         | What it does                                                                              |
| ------------------ | ---------------------------------- | ----------------------------------------------------------------------------------------- |
| `resolveActor`     | `actors`, `idempotency`, approvals | Says who is calling                                                                       |
| `idempotencyStore` | `idempotency`                      | `claim` (atomic), `complete`, `release`. `createMemoryIdempotencyStore` is for tests only |
| `subjectResolver`  |                                    | Loads the record and its ETag, so a stale `If-Match` is refused before the handler        |
| `policy`           | approvals                          | Allows, denies, or asks a person, on every endpoint that is not public                    |
| `rateLimiter`      |                                    | Sends `RateLimit` and `RateLimit-Policy`, answers 429                                     |

A request goes through sign-in (`resolveActor`), who may call, `authorize`, rate limit, validation, idempotency, subject, policy, handler, and then the answer is validated. The handler must still check the version where it writes (`ifMatch`), because the record can change in between. Saving the idempotency answer and your change is not one transaction: after a crash between them, the key stays claimed until your store frees it.

`expose: false` and `actors` need `resolveActor`: without it no caller is known to be an agent, and `implement` refuses an endpoint with `actors`.

An unexpected exception in a handler frees the idempotency key, so a retry runs the handler again. A handler must therefore make its change in one transaction: everything or nothing.

`createCursorCodec({ secret })` makes signed cursors bound to the filters of a list and to its scope (the endpoint, and the tenant when there is one), so a cursor of another list or tenant is refused. `createEventStream` answers with Server-Sent Events, with a comment every 15 seconds. Both need Web Crypto or web streams only; signing needs a secure context in a browser.

Start the source of a stream with its position, an item with only an `id` (use one such as `0` when nothing has happened yet). It is sent as soon as the stream is accepted, unless the caller resumes with `Last-Event-ID`. A source that gives no starting position leaves a caller whose connection drops before the first event without a position: it reconnects from the present and does not know what it missed. A stream endpoint cannot have `idempotency`.

Two parts follow drafts that may still change: `Idempotency-Key` (draft-ietf-httpapi-idempotency-key-header-09) and `RateLimit` (draft-ietf-httpapi-ratelimit-headers-12).

## Model and schemas

`buildApiModel(api)` from `@padosoft/openapi/model` gives the whole API as plain, versioned JSON (`modelVersion`), for generators.

`@padosoft/openapi/validation/zod` (Zod 4, an optional peer) has `findOpaqueRules(schema)`, which lists `refine`, `superRefine`, `transform` and custom rules that JSON Schema cannot express, and ready schemas: `id`, `timestamp`, `day`, `money`, `locale`, `openEnum`, `digest`, `untrustedText`. The `SchemaAdapter` interface is in `./validation`.

## Generate and call

The [`@padosoft/openapi-cli`](../openapi-cli) package writes a typed client with one documented method for each endpoint:

- `await api.notes.get(…)` returns the data, or throws an `ApiError`.
- `await api.notes.get(…).safe()` returns `{ ok: true, data }` or `{ ok: false, error }`, with typed errors.
- `client.use(defineClientMiddleware({ name, onRequest, onResponse, onError }))` adds logging, tokens and so on.

## The client

The generated client retries a `GET` twice after a network failure, 502, 503 or 504, and limits each attempt to 30 s. It waits as long as `Retry-After` asks, up to 10 s; when the server asks for more, that answer is the result.

**It follows no redirect.** A followed redirect sends the body and your own headers, such as `X-Api-Key`, to an address that can belong to someone else, so the call fails with a `ConnectionError` of reason `unexpectedAnswer`. This holds for calls, streams, pages and operations, also to the same origin. An API that has moved gets a new `baseUrl`. If you give your own `fetch`, or write a policy, pass the `Request` on, or copy it with `new Request(request, …)`, and pass a second argument on too: one built from the address alone follows redirects again. The client still refuses the answer, but the other server has been asked.

In React Native this needs `fetch` from `expo/fetch` in the runtime, which does not follow (read in the source of Expo 58, not run on a device). **The `fetch` built into React Native ignores the option** (0.89): the native layer follows, and the answer does not say so, so the client cannot refuse it.

### The `fetch` pipeline

`createFetch` from `@padosoft/openapi/client/fetch` returns a `fetch` with the behaviour you list. Use it on its own, or give the same policies to a client.

```ts
export const smartFetch = createFetch({
	policies: [
		timeout({ ms: 30_000 }),
		auth({ getToken: () => session.token, refresh: () => session.renew() }),
		dedupe(),
		retry({ attempts: 3 }),
	],
});
```

`createFetch` on its own keeps the redirect behaviour of the platform, which may follow with your own headers: pass `redirect: "manual"` to a request where that matters. After a redirect to another origin, `auth` does not renew the token and `retry` does not send again.

**The first policy is the outermost.** Keep the order above: the time limit then covers everything, and `dedupe` sees the `Authorization` header. A policy is `{ name, wrap(next) }`, so you can write your own: `retryAfterMs(response, now)` reads how long `Retry-After` asks to wait, and `compose(policies, send)` puts policies around your own sender of a `Request`.

| Policy                        | What it does                                                                                                                                         |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `timeout({ ms })`             | Limits the whole call, waits included, until the headers arrive. It does not limit reading the body                                                  |
| `auth({ getToken, refresh })` | Adds a bearer token. After a 401 it refreshes once for all waiting requests and sends again. A 401 or 403 with `step_up_required` goes to `onStepUp` |
| `dedupe()`                    | Identical `GET`s in flight share one request                                                                                                         |
| `retry({ attempts })`         | Tries again only where that cannot repeat the work, and waits as `Retry-After` asks                                                                  |

`dedupe` compares the address, **all** headers and the request options (`cache`, `credentials`, `redirect` and so on). Only `traceparent`, `tracestate`, `x-correlation-id` and `x-request-id` are left out; `ignore` adds more and `vary` puts one back. It cannot see cookies or sign-ins that the platform adds by itself, options that one runtime alone has (the `dispatcher` of Node), or what a policy after it adds. So in a client, say who is calling with `auth`, `headers` or a middleware, never with a policy in `policies`. A `GET` can also join one sent before a write ended.

In Chromium, `text()` and `json()` of a deduplicated answer that is aborted while being read fail with a `TypeError`; reading `body` with a reader gives the abort's reason.

### Pages, long work and streams

Below, `NotesClient` and `notesPageQueries` are what `openapi generate` writes for an API with a group of notes. A client takes the same policies. With `retry`, the built-in retries stop; with `timeout`, the built-in limit goes. Each of these exists only on endpoints that declare it.

```ts
export const api = new NotesClient({
	auth: auth({
		getToken: () => session.token,
		refresh: () => session.renew(),
	}),
	baseUrl: "https://notes.example",
	retry: retry(),
	timeout: timeout({ ms: 30_000 }),
});

export const follow = async (signal: AbortSignal) => {
	// Pages: `.pages()` gives each page, `.items()` each item.
	for await (const note of api.notes.list({}, { signal }).items()) {
		show(note.text);
	}

	// Long work: aborting stops the waiting, not the work.
	const { url } = await api.notes
		.render({ params: { note_id: "a" } })
		.wait({ onProgress: (operation) => show(operation.status), signal });
	show(url);

	// Streams: `reset` means that events were lost.
	for await (const event of api.notes.watch({ signal })) {
		if (event.type === "reset") {
			await reload();
		} else {
			show(event.data.text);
		}
	}
};
```

A walk stops with an error when a server repeats a cursor. `wait` follows `Location` at the pace of `Retry-After` and throws `OperationFailedError` or `OperationCancelledError`. When a person must approve first it throws `ApprovalRequiredError`, and `waitForApproval` follows the proposal. A stream reconnects with `Last-Event-ID` and starts when you iterate it.

### Infinite queries and React Native

```ts
// Infinite queries, for `useInfiniteQuery`.
export const notePages = infiniteQueryOptions(notesPageQueries.list(api));

export const nativeClient = (fetch: Fetch, randomId: () => string) =>
	new NotesClient({
		baseUrl: "https://notes.example",
		runtime: createReactNativeRuntime({ fetch, randomId }),
		timeout: timeout({ ms: 30_000 }),
	});
```

React Native needs a `fetch` that streams (such as Expo's) and a source of random ids, and the `timeout` policy because it lacks `AbortSignal.timeout`. `wait` also needs a complete `URL`.

## Definitions that are refused

`define…` functions, `implement` and `createOpenApiDocument` refuse an unknown key and name the nearest one that exists, and a part that was not made by its `define…` function. `defineApi` refuses two groups or endpoints with one id, two endpoints with one method and path, and two names for one parameter (`/n/{id}` beside `/n/{noteId}`). A schema name (`.meta({ id })`) may hold letters, digits, `.`, `-` and `_`. A time in `deprecated` needs its zone; a plain date is read as UTC. A `default` made by a function is left out of the model and the document.

## Subpaths

| Subpath                 | Use it for                                                           | Optional peer                  |
| ----------------------- | -------------------------------------------------------------------- | ------------------------------ |
| `.`                     | `defineApi`, definitions, errors and types                           |                                |
| `./server`              | Handlers, for any server                                             |                                |
| `./server/hono`         | Mounting a server on a Hono app                                      | `hono`                         |
| `./client`              | The small runtime behind the generated client                        |                                |
| `./client/fetch`        | `createFetch`, its policies and `readEventStream`                    |                                |
| `./client/pages`        | Walking the pages of a list                                          |                                |
| `./client/operations`   | Waiting for long work and approvals                                  |                                |
| `./client/streams`      | Reading a stream of typed events                                     |                                |
| `./client/infinite`     | Infinite queries for TanStack Query                                  |                                |
| `./client/react-native` | A runtime for React Native                                           |                                |
| `./client/validation`   | Checking in the client what it sends and receives, with the schemas  |                                |
| `./document`            | OpenAPI 3.1, and reading existing `zod-to-openapi` route collections |                                |
| `./events`              | CloudEvents, signatures, and the webhook receiver and sender         |                                |
| `./model`               | The API as plain JSON                                                |                                |
| `./validation`          | The `SchemaAdapter` interface                                        |                                |
| `./validation/zod`      | The Zod adapter and ready schemas                                    | `zod`                          |
| `./mcp`                 | Endpoints with `agent.expose` as MCP tools                           | `@modelcontextprotocol/server` |
| `./internal`            | For the tools of this toolkit only, without a promise of stability   |                                |
| `./mock`                | A typed fake API made from the examples                              |                                |

The generated TanStack Query helpers need `@tanstack/react-query` in the project that uses them.

Every `define…` function refuses a key it does not know, when compiling and at start.

The code on this page comes from files under `tests`, such as `tests/runtime/example.ts`, which are type-checked.

---

name: add-endpoint
description: Add an endpoint to an API made with @padosoft/openapi. Use when asked to add a route, action or operation to the API.
---

# Add an endpoint

Never register routes or write request types by hand. The definition is the source.

1. Look first: `openapi list <word>`. If an endpoint already does it, say so and stop.
2. Create it: `openapi new endpoint <group> <name>`. For a new group, first `openapi new group <group>`. Names are camelCase.
3. Fill the definition. Read `AGENTS.md` and a neighbouring endpoint.
   - `method`, `path` (plural nouns, no verbs unless listed in `actions`), `summary` without a final dot, `description` that says when to use it.
   - `request`: `.describe()` on every field, `.max()` on every text and list.
   - `responses`, each with a `defineExample`. Use `ada@example.com` and obvious placeholders.
   - Who may call: `scopes`, or `actors`. `access: "public"` only when anybody, signed in or not, may call it.
   - `POST` that creates or starts something: `idempotency: "required"`.
   - `PATCH` and `DELETE`: `concurrency: "if_match"`.
   - `agent`: keep `{ expose: false }` unless a person asked for agents to use it. A writing endpoint needs `describe`: `"Archive the note {/params/id}"`.
   - Text written by others: `untrustedContent: true`.
4. `openapi generate`. Never edit generated files.
5. Write the handler. Check the version where you write when the endpoint has `concurrency`.
6. `openapi check`. Fix every finding; `openapi explain <code>` shows how. Read warnings too.
7. `openapi diff`, then the type check and the tests.

## Stop and ask a person

These are decisions, not mistakes. Do not go on without a yes.

- A breaking change.
- A new scope.
- Making an endpoint public.
- Making a writing endpoint visible to agents.
- Returning personal data that no endpoint returned before.
- Silencing a finding with `allow: [{ code, reason }]`.

## Done

`openapi check` and `openapi diff` exit with 0, types and tests pass, and no `TODO` is left.

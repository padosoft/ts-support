---

name: change-endpoint
description: Change, rename, deprecate or remove an endpoint of an API made with @padosoft/openapi. Use before editing any definition that callers already use.
---

# Change an endpoint

1. Before editing, check the released model exists: `openapi diff` must run. If it says there is no baseline, ask which commit was released. Do not write a baseline from your own changes.
2. Edit the definition, not the generated files.
3. `openapi generate`, then `openapi check`, then `openapi diff`.
4. Read each finding: `openapi explain <code>`.

## What breaks callers

| Change                            | In a request | In an answer              |
| --------------------------------- | ------------ | ------------------------- |
| Add an optional field             | fine         | fine                      |
| Add a required field              | breaks       | fine                      |
| Remove or rename a field          | breaks       | breaks                    |
| Make a field nullable or optional | fine         | breaks                    |
| Tighten a limit or pattern        | breaks       | fine                      |
| Loosen a limit or pattern         | fine         | warning                   |
| Add a value to a fixed list       | fine         | breaks, unless `openEnum` |

Removing an endpoint, changing its id, path or method, and requiring a new scope also break, and so does ending `access: "public"`. Making an endpoint public does not break callers, and `diff` warns about it. `cannot compare` is not a pass: check by hand and ask.

An event is stricter: in its `data`, only adding an optional field, adding a value to an `openEnum`, and changing descriptions or examples are safe. Anything else is a new version next to the old one.

## Instead of breaking

Add the new field or endpoint beside the old one. Keep the old one working, and mark it:

```ts
deprecated: {
	since: "2026-01-10",
	sunset: "2026-07-01",
	replacement: "notes.list",
	reason: "Pages are better.",
},
```

It may be removed after the `sunset` date of the released model, or in a new major version of `defineApi`. Never raise the major version or set a sunset date on your own.

## Stop and ask a person

- A breaking change, however small.
- A new scope.
- Making an endpoint public.
- Making a writing endpoint visible to agents.
- Returning personal data that no endpoint returned before.
- Silencing a finding with `allow: [{ code, reason }]`.
- Writing a new baseline: `openapi diff --write-baseline` belongs to a release.

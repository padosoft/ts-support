# @padosoft/utilities

## 1.16.0

### Minor Changes

- [#95](https://github.com/padosoft/ts-support/pull/95) [`f756e02`](https://github.com/padosoft/ts-support/commit/f756e0287f7b3099d8588a4e80bcc49a10dcd3da) Thanks [@47PADO47](https://github.com/47PADO47)! - New HTTP helpers in `@padosoft/utilities/lib/http`: `createFetch` (real timeout with abort, safe-method retry honouring `Retry-After`, RFC 9110), network error classification across React Native, expo/fetch and browsers, and RFC 9457 problem details (`toHttpError`).

## 1.15.0

### Minor Changes

- [#86](https://github.com/padosoft/ts-support/pull/86) [`f7346c1`](https://github.com/padosoft/ts-support/commit/f7346c19532c036d23b5d52ebf77b926fcbb15be) Thanks [@47PADO47](https://github.com/47PADO47)! - Add `singleFlight` (`lib/promise`), `toError` (`lib/errors`), `startObservation` (`lib/observe`), `parseVersion` and `compareVersions` (`lib/version`), `parseGitCommit` (`lib/git-commit`) and the Node-only `git.getCommit()` (`lib/git`).

## 1.14.0

### Minor Changes

- [#84](https://github.com/padosoft/ts-support/pull/84) [`42396b6`](https://github.com/padosoft/ts-support/commit/42396b69a4de9513abb9b2a300c169e62e29d313) Thanks [@47PADO47](https://github.com/47PADO47)! - Add `lib/crypto` (`constantTimeEqual`, `sha256Hex`, `toHex`), `isObject`, `removeKeys`, `getRandomEl`, `average` and `standardDeviation` in `lib/utils`, `dateAfterHours` in `lib/dates`, and the `NestedObject`, `WithoutKeys` and `AllKeys` types.

## 1.13.0

### Minor Changes

- [#77](https://github.com/padosoft/ts-support/pull/77) [`7e6df57`](https://github.com/padosoft/ts-support/commit/7e6df571fe59ae797504cb4bb9dac8668ee8a710) Thanks [@47PADO47](https://github.com/47PADO47)! - New `resolveModuleInterop` helper in `@padosoft/utilities/lib/module-interop`. It resolves the real API of a CommonJS module imported through an ESM interop layer, checking the namespace, `ns.default` and `ns.default.default` (bounded depth, cycle-safe) and returning the first level that exposes every required key as a function (or that satisfies a type guard). If no level matches it throws an `Error` naming the missing keys and the shapes it inspected.

  Motivating incident: `@padosoft/apple-targets` 2.10.1 called `plist.parse` on a default import equal to the whole `module.exports` of `@expo/plist`, failing at runtime with `a.default.parse is not a function`. Use this helper instead of hand-written unwrapping.

## 1.12.0

### Minor Changes

- [#70](https://github.com/padosoft/ts-support/pull/70) [`090ff08`](https://github.com/padosoft/ts-support/commit/090ff08342cba2bab6835f7beadf03fd40e33075) Thanks [@47PADO47](https://github.com/47PADO47)! - `@padosoft/cli`: add `build bump`, `build check`, `build reset` and `release apps` commands (ported from the gescat mobile app scripts) for managing Expo app build numbers against EAS and tagging/releasing apps from their changesets CHANGELOG.

  `expo update` now defaults to the `latest` dist-tag (was `canary`) and, when `--tag` is omitted on an interactive terminal, prompts for `latest`, `next`, `canary` or a custom tag.

  Fix npm version lookups (`expo update`, `dep add`) silently resolving nothing on Windows.

  `@padosoft/utilities`: add runtime-agnostic `lib/build-number` (`computeVersionCode`, `incrementBuildNumber`, `resetBuildNumber`, `computeBuildVersions`) and `lib/changelog` (`extractChangelogSection`), plus `mapLimit` in `lib/promise`. Add Node-only subpath modules, kept out of the barrels: `lib/process` (`run`, `runOrThrow`, `runCommand`, `spawnProcess`, `toShellCommand`), `lib/git`, `lib/github`, `lib/npm` (`getTaggedVersion`), `lib/workspace` (`readWorkspacePackages`) and `lib/json-file`.

## 1.11.0

### Minor Changes

- [#61](https://github.com/padosoft/ts-support/pull/61) [`06f761d`](https://github.com/padosoft/ts-support/commit/06f761d6f2b6e60fba6e4a8502f8c3a10c40e3a0) Thanks [@47PADO47](https://github.com/47PADO47)! - Request params/body are now typed from zod **input** instead of output.

  **@padosoft/utilities** — `ConvertMaybeZod` and `DeepConvertMaybeZod` gain an optional second type parameter `Mode extends ZodInferMode` (`"input" | "output" | "infer"`, default `"infer"` = output, so existing usage is unchanged). New exports `ZodInferMode` and `InferZod`.

  **@padosoft/zod-to-openapi-client** — the request `parameters` and `requestBody` converters now use `ConvertMaybeZod<…, "input">`; the response converter keeps `"output"`. This means a request field declared with zod `.default()` is now **optional** on the generated client method (the caller may omit it — the server applies the default), instead of being incorrectly required. Responses are unaffected. Consumers no longer need per-call `as` casts to reconcile defaulted request params.

## 1.10.1

### Patch Changes

- [`7cc1633`](https://github.com/padosoft/ts-support/commit/7cc1633acd60e18dd63e0e222c2364153ec5b36e) Thanks [@47PADO47](https://github.com/47PADO47)! - chore: remove zod export from barrel

- [`7cc1633`](https://github.com/padosoft/ts-support/commit/7cc1633acd60e18dd63e0e222c2364153ec5b36e) Thanks [@47PADO47](https://github.com/47PADO47)! - remove turbo from barrel export

## 1.10.0

### Minor Changes

- [`8692f00`](https://github.com/padosoft/ts-support/commit/8692f0093e251786a9b63cf70ea40e8cc164800b) Thanks [@47PADO47](https://github.com/47PADO47)! - add date fortmat functions

## 1.9.1

### Patch Changes

- [`0b337a7`](https://github.com/padosoft/ts-support/commit/0b337a7a1ce08de08546b9120be116f779312947) Thanks [@47PADO47](https://github.com/47PADO47)! - refactor withTimeout

## 1.9.0

### Minor Changes

- [`d93a1df`](https://github.com/padosoft/ts-support/commit/d93a1df76d64354a13f188d117913598b4d3d04b) Thanks [@47PADO47](https://github.com/47PADO47)! - Add `withTimeout` promise utility that rejects with a custom error message if a promise does not settle within the specified timeout

### Patch Changes

- [`19d02df`](https://github.com/padosoft/ts-support/commit/19d02df49edb16faef67a3bb787e501d255622c1) Thanks [@47PADO47](https://github.com/47PADO47)! - - `QueryLeaf.$key` and `$query` now use a `const` type parameter so that call-site arguments are inferred at their narrowest type — string literals stay literal, object properties keep their exact values. The return types are `readonly [...TKey, ...TCallArgs]`, so hovering shows the actual values passed rather than the widened parameter types.

## 1.8.1

### Patch Changes

- [`8364a7f`](https://github.com/padosoft/ts-support/commit/8364a7fef95b7679c72d792b965dad7710cd9dee) Thanks [@47PADO47](https://github.com/47PADO47)! - - `QueryLeaf.$key` now returns a precisely typed tuple `readonly [...TKey, ...TArgs]` instead of `readonly unknown[]`, so hovering over `proxy.v1.auth.login.$key(body)` shows the exact key shape.
  - `QueryLeaf.$query` now returns `QueryDescriptor<TResult, readonly [...TKey, ...TArgs]>`, giving the same precision to `queryKey` when spreading into `useQuery()`.

## 1.8.0

### Minor Changes

- [`d73d023`](https://github.com/padosoft/ts-support/commit/d73d0231ff68f4e2bb623fd51f5e92a85390180a) Thanks [@47PADO47](https://github.com/47PADO47)! - Add tuple head and tail utilities

## 1.7.1

### Patch Changes

- [`3f6547f`](https://github.com/padosoft/ts-support/commit/3f6547faa0936f68282a8720392b1531b8900755) Thanks [@47PADO47](https://github.com/47PADO47)! - - Fix `QueryProxy` infinite `.$query` chaining and add typed `all` namespace key.
  - `$query` and `$key` are now hidden inside the proxy — accessing `proxy.$query` returns `undefined` instead of re-wrapping the proxy, so `apiClient.$query.$query.$query` is no longer possible (also a TS error).
  - Every proxy node now exposes an `all` property returning the frozen key array for that namespace, enabling bulk invalidation: `queryClient.invalidateQueries({ queryKey: apiClient.$query.v1.loyalty.all })`.
  - `all` is now a first-class key in the mapped type (not an intersection), so it appears first in IDE autocomplete.

## 1.7.0

### Minor Changes

- [`1150528`](https://github.com/padosoft/ts-support/commit/115052813066412d05798c718ebd957031d5127a) Thanks [@47PADO47](https://github.com/47PADO47)! - Fix `Configuration` `this` binding lost when passed to `useSyncExternalStore`, add optional overrides parameter to constructor, add `ReactiveConfiguration` subclass with built-in `useConfig` hook method and new overrides methods.

## 1.6.0

### Minor Changes

- [`0c293e9`](https://github.com/padosoft/ts-support/commit/0c293e99dbc8158dd373f6bd7ea95669d4dff8cc) Thanks [@47PADO47](https://github.com/47PADO47)! - Add `runtime` module to utilities with cross-runtime detection helpers (`isBrowser`, `isNode`, `supportsTTY`, `supportsColors`, `supportsUnicode`, `supportsAnsi`, etc.).

  Replace `node:util` dependency in `chalk` with a self-contained ANSI implementation — the package now bundles cleanly in React Native (Metro) and browser bundlers.

  Update `consoleTransport` to use CSS-based coloring (`%c` format) in browser environments, falling back to ANSI escape codes in Node and React Native.

## 1.5.1

### Patch Changes

- [#36](https://github.com/padosoft/ts-support/pull/36) [`340c2e5`](https://github.com/padosoft/ts-support/commit/340c2e549fd97a36918e53d612217533e4c626d6) Thanks [@47PADO47](https://github.com/47PADO47)! - Re-publish with properly resolved workspace dependencies (`workspace:^` → real semver) now that the CI pipeline uses `bun pm pack`.

## 1.5.0

### Minor Changes

- [#32](https://github.com/padosoft/ts-support/pull/32) [`b8068c4`](https://github.com/padosoft/ts-support/commit/b8068c410a773cf4c732d9f812be6d347c81de49) Thanks [@47PADO47](https://github.com/47PADO47)! - Add `chalk` utility built on `node:util` `styleText`.
  - `@padosoft/utilities`: new `./lib/chalk` subpath export — a chainable, proxy-based `chalk` instance backed by Node's native `styleText` (auto-respects `NO_COLOR`/`FORCE_COLOR`)
  - `@padosoft/logger`: console transport colors now use `chalk` instead of raw ANSI escape codes
  - `@padosoft/cli`: CLI output (skip/write/create/error) is now colorized via `chalk`

## 1.4.1

### Patch Changes

- [#25](https://github.com/padosoft/ts-support/pull/25) [`997d4a0`](https://github.com/padosoft/ts-support/commit/997d4a0c316e44dc154c358f2a1b8af2bf5350ff) Thanks [@47PADO47](https://github.com/47PADO47)! - Add `withZodDefaults`, `inspectSettledPromiseResults`, and `createCurrencyFormatter` utilities extracted from gescat-mobile-app.

## 1.4.0

### Minor Changes

- [#18](https://github.com/padosoft/ts-support/pull/18) [`d2d2d99`](https://github.com/padosoft/ts-support/commit/d2d2d9936618c54b6d3a918241efda208ae3bf46) Thanks [@47PADO47](https://github.com/47PADO47)! - Add generic `Configuration<TConfig>` class and `defineConfigOverride` utility.

  `Configuration<TConfig>` is a typed singleton store with override support, `useSyncExternalStore`-compatible `subscribe`/`getSnapshot`, and a `get()` overload. `defineConfigOverride` pairs a config key with a transform function for composable, type-safe overrides.

- [#16](https://github.com/padosoft/ts-support/pull/16) [`eb9587d`](https://github.com/padosoft/ts-support/commit/eb9587d1ba7dbe867b37886fe240b43d105dc75b) Thanks [@47PADO47](https://github.com/47PADO47)! - add createQueryProxy — path-derived query keys for any typed object

## 1.3.2

### Patch Changes

- [`b017a2c`](https://github.com/padosoft/ts-support/commit/b017a2cd9669260f2dd28eec06579a902175aece) Thanks [@47PADO47](https://github.com/47PADO47)! - bump deps

- [`04164dc`](https://github.com/padosoft/ts-support/commit/04164dca58cf74eb0d2cc8aca017f2ae6fe4eefd) Thanks [@47PADO47](https://github.com/47PADO47)! - add new mutable utilities

## 1.3.1

### Patch Changes

- [`d01b29f`](https://github.com/padosoft/ts-support/commit/d01b29fb568b4b513a89c806c7f19f056fd7797f) Thanks [@47PADO47](https://github.com/47PADO47)! - update deps

## 1.3.0

### Minor Changes

- [`ab3d36e`](https://github.com/padosoft/ts-support/commit/ab3d36e1cd5002925e63f59683fc66e7c8f8c1f7) Thanks [@47PADO47](https://github.com/47PADO47)! - update tsdown

### Patch Changes

- [`ab3d36e`](https://github.com/padosoft/ts-support/commit/ab3d36e1cd5002925e63f59683fc66e7c8f8c1f7) Thanks [@47PADO47](https://github.com/47PADO47)! - update deps

## 1.2.2

### Patch Changes

- [`e4f1ba8`](https://github.com/padosoft/ts-support/commit/e4f1ba8acf343670ebfd5251774af6c3c98a08ff) Thanks [@47PADO47](https://github.com/47PADO47)! - update deps

## 1.2.1

### Patch Changes

- [`873297d`](https://github.com/padosoft/ts-support/commit/873297d85c8088ec344d8380e88cbc069da489d6) Thanks [@47PADO47](https://github.com/47PADO47)! - fix types exports

## 1.2.0

### Minor Changes

- [`9dec4cc`](https://github.com/padosoft/ts-support/commit/9dec4cc15a9c3b5952da7ed399afea197eee51cf) Thanks [@47PADO47](https://github.com/47PADO47)! - add new utils

## 1.1.1

### Patch Changes

- [`05962c6`](https://github.com/padosoft/ts-support/commit/05962c63e18a7f84e57384354cf1382da4260238) Thanks [@47PADO47](https://github.com/47PADO47)! - fix package exports

- [`9b52597`](https://github.com/padosoft/ts-support/commit/9b52597e169d50cf8874eb7cde4b612a0fecda4a) Thanks [@47PADO47](https://github.com/47PADO47)! - add new utilities

## 1.1.0

### Minor Changes

- bdf8d88: Migrate compiler to tsdown

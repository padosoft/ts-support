# @padosoft/config

## 1.5.3

### Patch Changes

- [#90](https://github.com/padosoft/ts-support/pull/90) [`055a9c4`](https://github.com/padosoft/ts-support/commit/055a9c4888e6cd61b9c46b28bf909710b2c60aea) Thanks [@47PADO47](https://github.com/47PADO47)! - Upgrade dependencies to their latest versions, and fix request body types with `@asteasolutions/zod-to-openapi` 9.

## 1.5.2

### Patch Changes

- [#82](https://github.com/padosoft/ts-support/pull/82) [`d286075`](https://github.com/padosoft/ts-support/commit/d2860756416914869c534f8b1fefa1a730d993f1) Thanks [@47PADO47](https://github.com/47PADO47)! - Exclude `.changeset/*.md` from the shared Biome preset (`@padosoft/config/tools/biome`). Biome 2.6 formats Markdown and rewrote changeset frontmatter (`"@pkg": minor` followed by `---`) into a setext heading (`## "@pkg": minor`), which broke `changeset version` with "could not parse changeset - missing or invalid frontmatter".

## 1.5.1

### Patch Changes

- [#74](https://github.com/padosoft/ts-support/pull/74) [`f4f6ac9`](https://github.com/padosoft/ts-support/commit/f4f6ac997c50a96ce5d9e71653b2a0d15acf9496) Thanks [@47PADO47](https://github.com/47PADO47)! - Aggiornate le dipendenze entro i range semver (`unplugin` ^3.7.0).

## 1.5.0

### Minor Changes

- [#65](https://github.com/padosoft/ts-support/pull/65) [`24a9c73`](https://github.com/padosoft/ts-support/commit/24a9c73f3075b7f208790feed1a80082b39acfef) Thanks [@47PADO47](https://github.com/47PADO47)! - Make `@padosoft/config/types/i18next` actually augmentable, and configurable.

  `I18nConfig` declared `Locale: never; Translation: never`, so augmenting it failed with TS2717. Apps usually keep the augmentation in a `.d.ts` file, where `skipLibCheck: true` hid the error: `resources` stayed `never` and every `t()` call failed with "Type instantiation is excessively deep". Including the file without augmenting it broke `t()` the same way.
  - `I18nConfig` is now an empty interface and its members are read with `infer`, so every member is optional. `Locale` falls back to `string`. Without a `Translation`, i18next keeps its default, permissive typing.
  - New optional members `DefaultNS`, `EnableSelector` and `StrictKeyChecks` map to i18next's `defaultNS`, `enableSelector` and `strictKeyChecks`. Only declared members reach `CustomTypeOptions`, so other i18next options can still be set there directly.
  - `Locale` and `Translation` are exported. `i18n.languages` is now `readonly Locale[]`, matching i18next.
  - `CustomI18NTypeOptions` no longer has `lng` and `fallbackLng`, which i18next doesn't read from its type options.
  - Fixed the JSDoc example (it augmented `@gescat/i18n/config`) and documented the setup in the README, including how `skipLibCheck` hides augmentation errors.

- [#68](https://github.com/padosoft/ts-support/pull/68) [`5249c99`](https://github.com/padosoft/ts-support/commit/5249c9949b95149863f0890e0cb889f7265b783a) Thanks [@47PADO47](https://github.com/47PADO47)! - New `@padosoft/config/compiler/plugins/reference-directives` rolldown plugin, now included by the `tsdown()` factory.

  With `isolatedDeclarations`, tsdown generates declarations with Oxc, which drops triple-slash reference directives. The plugin puts back the ones marked `preserve="true"` on top of each declaration file, as `tsc` does, collecting them from every module bundled into it and rebasing `path` references on the output. Unmarked directives are left out, as `tsc` leaves them out since TypeScript 5.5, so packages built with the factory only change when a source opts in.

  `@padosoft/config`'s own type entries now use it: `types/nativewind` and `types/css` mark their directives `preserve="true"`, and the package's `tsdown.config.ts` no longer carries its own copy of the plugin.

### Patch Changes

- [#66](https://github.com/padosoft/ts-support/pull/66) [`9bc5206`](https://github.com/padosoft/ts-support/commit/9bc5206a6e18e045f9f993659db0a55c4128d0f6) Thanks [@47PADO47](https://github.com/47PADO47)! - Fix `@padosoft/config/types/nativewind`, `types/expo-router` and `types/css`, which the declaration build published broken.
  - `types/nativewind` was an empty `export {}`: Oxc's declaration emit drops `/// <reference />` directives, and the entry is only that directive. The build now copies each entry's reference directives back on top of its `.d.mts` (rebasing `path` ones on the output).
  - `types/expo-router` lost its import aliases in the bundled `.d.mts`, so every augmented interface extended itself (TS2310, hidden by `skipLibCheck`) and nothing was added. It now uses a namespace import, which bundles correctly.
  - `types/css` declared nothing: the bundled `.d.mts` is a module, where `declare module "*.css"` is ignored. The declarations now live in a script, `src/types/ambient/css.d.ts`, which the entry references.
  - `typescript/expo` no longer lists `@padosoft/config/types/css` in `types`: Expo apps get CSS module types from `expo/types`, and loading both is a `Duplicate identifier` error. Nothing changes for them, since the entry was empty until now.

  A new test builds the type entries with the package's tsdown config and compiles a consumer fixture against the output with `skipLibCheck: false`.

## 1.4.1

### Patch Changes

- [#60](https://github.com/padosoft/ts-support/pull/60) [`54d6e8f`](https://github.com/padosoft/ts-support/commit/54d6e8fdfa7453feeb2bfeac87ca7c52609713a1) Thanks [@lopadova](https://github.com/lopadova)! - Split the base tsconfig by TypeScript major so both TS 6 and TS 7 projects work.

  The four options deleted in TypeScript 7 (`noImplicitUseStrict`, `noStrictGenericChecks`, `suppressExcessPropertyErrors`, `suppressImplicitAnyIndexErrors`) made every `ts:check` fail with TS5023 under typescript 7.0.2 before any real code was checked. All four were set to `false` (the default), so they are semantically no-ops.
  - `@padosoft/config/typescript/base-ts7` — new, holds the shared TS 7-clean option set; destined to become the single base once TS 7 is the norm.
  - `@padosoft/config/typescript/base` — now extends `base-ts7` and re-adds only the four TS 6-only options, so projects still on TypeScript 6 keep them set explicitly.

  The ready-to-use configs (`compiler`, `hono`, `expo`) now extend `base-ts7` so they stay TS 7-safe; extend `base` directly if you are on TypeScript 6 and want the four options set explicitly.

## 1.4.0

### Minor Changes

- [#55](https://github.com/padosoft/ts-support/pull/55) [`5481f20`](https://github.com/padosoft/ts-support/commit/5481f2039d5b0c999536fbd3e26c5138d9cd26fa) Thanks [@47PADO47](https://github.com/47PADO47)! - Convert the hono/openapi → zod import-replacement plugin to unplugin, adding per-bundler entrypoints (vite, rollup, rolldown, webpack, rspack, esbuild, farm) under `compiler/plugins/hono-zod/*`. The `compiler/plugins/hono-zod` default export remains a rolldown plugin for backward compatibility.

## 1.3.2

### Patch Changes

- [#36](https://github.com/padosoft/ts-support/pull/36) [`340c2e5`](https://github.com/padosoft/ts-support/commit/340c2e549fd97a36918e53d612217533e4c626d6) Thanks [@47PADO47](https://github.com/47PADO47)! - Re-publish with properly resolved workspace dependencies (`workspace:^` → real semver) now that the CI pipeline uses `bun pm pack`.

## 1.3.1

### Patch Changes

- [`040fdab`](https://github.com/padosoft/ts-support/commit/040fdab4e3d12026c7c28dcb724adf47756811e7) Thanks [@47PADO47](https://github.com/47PADO47)! - fix package.json files

## 1.3.0

### Minor Changes

- [`3a27e7c`](https://github.com/padosoft/ts-support/commit/3a27e7cef1b942f5b09cf4322cf0daa38c7668df) Thanks [@47PADO47](https://github.com/47PADO47)! - Add `init editor` CLI command to scaffold `.vscode/settings.json` and `.zed/settings.json` from canonical Biome-focused editor settings.

  Usage: `bunx @padosoft/config init editor [--force]`

## 1.2.2

### Patch Changes

- [`b017a2c`](https://github.com/padosoft/ts-support/commit/b017a2cd9669260f2dd28eec06579a902175aece) Thanks [@47PADO47](https://github.com/47PADO47)! - bump deps

## 1.2.1

### Patch Changes

- [`d01b29f`](https://github.com/padosoft/ts-support/commit/d01b29fb568b4b513a89c806c7f19f056fd7797f) Thanks [@47PADO47](https://github.com/47PADO47)! - update deps

## 1.2.0

### Minor Changes

- [`ab3d36e`](https://github.com/padosoft/ts-support/commit/ab3d36e1cd5002925e63f59683fc66e7c8f8c1f7) Thanks [@47PADO47](https://github.com/47PADO47)! - update to typescript@6

- [`ab3d36e`](https://github.com/padosoft/ts-support/commit/ab3d36e1cd5002925e63f59683fc66e7c8f8c1f7) Thanks [@47PADO47](https://github.com/47PADO47)! - update tsdown

### Patch Changes

- [`ab3d36e`](https://github.com/padosoft/ts-support/commit/ab3d36e1cd5002925e63f59683fc66e7c8f8c1f7) Thanks [@47PADO47](https://github.com/47PADO47)! - update deps

## 1.1.7

### Patch Changes

- [`e4f1ba8`](https://github.com/padosoft/ts-support/commit/e4f1ba8acf343670ebfd5251774af6c3c98a08ff) Thanks [@47PADO47](https://github.com/47PADO47)! - update deps

## 1.1.6

### Patch Changes

- [`873297d`](https://github.com/padosoft/ts-support/commit/873297d85c8088ec344d8380e88cbc069da489d6) Thanks [@47PADO47](https://github.com/47PADO47)! - fix types exports

## 1.1.5

### Patch Changes

- [`9dec4cc`](https://github.com/padosoft/ts-support/commit/9dec4cc15a9c3b5952da7ed399afea197eee51cf) Thanks [@47PADO47](https://github.com/47PADO47)! - update tsdown

## 1.1.4

### Patch Changes

- [`2acb73a`](https://github.com/padosoft/ts-support/commit/2acb73a9756df5e8b1c948c90859220af0a9e263) Thanks [@47PADO47](https://github.com/47PADO47)! - update tools config

## 1.1.3

### Patch Changes

- [`5a9c998`](https://github.com/padosoft/ts-support/commit/5a9c998e2bb601458bf3aed0e8e6ec5323f7dd2f) Thanks [@47PADO47](https://github.com/47PADO47)! - update exports

## 1.1.2

### Patch Changes

- [`40564ee`](https://github.com/padosoft/ts-support/commit/40564ee614b8b065cb07ebb862044739b2ec9ed4) Thanks [@47PADO47](https://github.com/47PADO47)! - fix defaultCustomExports location update

## 1.1.1

### Patch Changes

- [`2aedb22`](https://github.com/padosoft/ts-support/commit/2aedb22d494e362ef7aa2f973294cf6109da4684) Thanks [@47PADO47](https://github.com/47PADO47)! - add config package.json exports

- [`f51d05b`](https://github.com/padosoft/ts-support/commit/f51d05b30bb2335fbbddf043815238e34ea29361) Thanks [@47PADO47](https://github.com/47PADO47)! - fix package.json exports

## 1.1.0

### Minor Changes

- bdf8d88: Migrate compiler to tsdown

## 1.0.1

### Patch Changes

- ef3d6dc: Compile @padosoft/config .ts files

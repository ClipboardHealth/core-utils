# @clipboard-health/oxlint-plugin

Clipboard's custom Oxlint rules. Consumers should normally use the presets exported by
`@clipboard-health/oxlint-config`.

The package is independent of ESLint and `@typescript-eslint`. Its standard `create(context)`
rules are also re-exported by `@clipboard-health/eslint-plugin` for repositories that still use
ESLint.

## Rules

- `enforce-contract-in-controllers`
- `enforce-ts-rest-in-controllers`: deprecated alias of `enforce-contract-in-controllers`, removed
  in the next major version
- [`enforce-zod-imports`](#zod-imports-in-shipped-code)
- `no-ambiguous-positional-parameters`
- `no-empty-boolean-call`
- `no-cross-contract-imports`
- `no-parallel-mongo-session-ops`
- `no-raw-color`
- `no-raw-typography`
- `no-tests-in-contract-packages`
- `no-unindexable-mongo-regex`
- `require-assign-inline-vars-contract`
- `require-contract-fixture-construction`
- `require-contract-response-parse`
- `require-http-module-factory`
- `require-run-validators-with-upsert`
- `require-shared-pagination-links`
- `require-to-declared-error`
- `require-zod-import-in-contracts` is deprecated. A declaration check in CI will replace it
  ([ATD-682](https://linear.app/clipboardhealth/issue/ATD-682)).
- `suppression-policy`

## Configuration

Use the `customRules` preset from `@clipboard-health/oxlint-config` to register the plugin and
apply the shared controller, module, contract, and cross-contract-import scopes. The
`contractFixtures` preset enables fixture-construction checks in tests.

`no-empty-boolean-call`, `require-contract-response-parse`, and
`require-run-validators-with-upsert` are opt-in because their safe adoption scope is
repository-specific.

`customRules` enables `no-tests-in-contract-packages` from `@clipboard-health/oxlint-config` 3.0.0.
It reports only test files inside `packages/contract-*` directories, excluding
`packages/contract-core`.

`no-parallel-mongo-session-ops` is also opt-in. Out of the box it covers `Promise.all`,
`Promise.allSettled`, `Promise.race`, and `Promise.any`. Repositories with their own
bounded-concurrency helpers must name them, or those call sites go unchecked:

```ts
"@clipboard-health/no-parallel-mongo-session-ops": [
  "warn",
  { additionalPrimitives: ["batchPromiseAllWithLimit", "batchPromiseAllSettledWithLimit"] },
],
```

Exclude tests: app-level session objects such as `session.sessionUserId` share the name but are
unrelated to MongoDB sessions.

`no-unindexable-mongo-regex` is opt-in. It reports a MongoDB filter regex that no index can bound:
a case-insensitive one, one not anchored with `^`, or one whose first atom after `^` isn't
literal text, such as `^\s*`. It also reports `new RegExp(value, "i")` built from a runtime value,
because a regex built in one function and queried in another is invisible at the filter. Enable
it on code that queries MongoDB, not on tests. `knownViolations` holds per-file counts for
violations that predate the rule; a listed file may shrink but not grow. A line disabled with an
`oxlint-disable-next-line` or `oxlint-disable-line` directive and a reason is an exception outside
the count:

```ts
"@clipboard-health/no-unindexable-mongo-regex": [
  "error",
  { knownViolations: { "src/users/user.repository.ts": 2 } },
],
```

`no-raw-color` is opt-in. It reports raw colors in string literals, JSX attribute values, and the
static parts of template literals, including tagged templates such as `` css`color: #fff;` ``:

- hex colors with 3, 4, 6 or 8 digits (`#fff`, `#ffffff80`) at the start of the string or after
  whitespace or one of `:;,()`, so URL fragments (`/page#abc`) and headings (`# Title`) pass
- `rgb(`, `rgba(`, `hsl(` and `hsla(`, in any case and with optional whitespace before `(`

Use a `tokens.color.*` token in TypeScript or a `var(--cb-color-*)` variable in CSS instead.

Each color is a separate report at its own line and column, so `"linear-gradient(#000, #fff, #ccc)"`
reports three, and a disable comment above one line of a multi-line `` css`...` `` block covers only
that line. Named colors such as `red` or `transparent`, JSX text, comments and import or export
specifiers are not checked. Scope theme files out with `overrides` or `ignorePatterns`. Disable a single exception
with a reason that says why it needs a raw color:

```ts
// oxlint-disable-next-line @clipboard-health/no-raw-color -- <reason>
```

`no-raw-typography` is opt-in. It reports literal values on `fontSize`, `fontWeight`, `fontFamily`,
`lineHeight`, `letterSpacing` and `font` in style objects. A style object is:

- any object inside a JSX attribute expression: `sx={{}}`, `sx={(theme) => ({})}`, `sx={[...]}`,
  `style={{}}`
- an object argument of `styled()`, `styled.x()`, `styled(X)()`, `css()`, or vanilla-extract
  `style()` and `styleVariants()`
- the initializer of a variable typed `SxProps` or `CSSProperties`, or whose name contains `sx`,
  `style` or `css` in any case, and an object cast or `satisfies` with one of those types
- any object nested in one of these, such as selectors (`"&:hover": {}`) and breakpoint values
  (`fontSize: { xs: 12, md: 14 }` or `fontSize: [12, 14]`)

An object assigned to a variable needs a matching variable name, type or cast, even inside a JSX
attribute expression: `sx={() => { const base = { fontSize: 14 }; return base; }}` is not reported.

A literal is a number, a string, a negative number, or a template literal without substitutions.
Both branches of a ternary are checked, and each literal is a separate report. That covers keyword
weights such as `"bold"`, numeric `400`, unitless `lineHeight: 1`, and every literal `fontFamily`,
including `monospace`. These pass:

- `0`
- `inherit`, `initial`, `unset` and `normal`
- identifiers and member expressions, such as `tokens.typography.bodyMd.fontSize`,
  `theme.typography.body2.fontSize` or `FONT_FAMILY`
- strings containing `var(--`
- MUI's `typography: "body2"` variant key
- CSS text in tagged templates, such as `` styled.div`font-size: 14px;` ``
- computed keys

The rule has no fixer: a px value maps to a text style only together with its line height and
weight. Use `<Text variant>` or `tokens.typography.<style>`. For weights, use
`tokens.typography.<style>.fontWeight` for regular (400) and
`tokens.typography.emphasis.{medium,semibold,bold}` for 500, 600 and 700. There is no standalone
400 token: 400 is the base weight of the body and caption styles.

| Style                    | Font size (px) | Line height (px) | Weight        |
| ------------------------ | -------------- | ---------------- | ------------- |
| `h1`                     | 48             | 56               | 500           |
| `h2`                     | 40             | 48               | 500           |
| `h3`                     | 32             | 36               | 500           |
| `h4`                     | 24             | 32               | 600           |
| `h5`                     | 20             | 28               | 600           |
| `h6`                     | 18             | 24               | 600           |
| `bodyLg`                 | 16             | 24               | 400           |
| `bodyMd`, `monoBodyMd`   | 14             | 20               | 400           |
| `bodySm`, `monoBodySm`   | 12             | 16               | 400           |
| `caption`, `monoCaption` | 11             | 16               | 400           |
| `micro`, `monoMicro`     | 10             | 12               | 600, mono 400 |

`display1` to `display6` change size by breakpoint, from 36/48 px down to 18/24 px on mobile, with
weight 500. Scope theme files out with `overrides` or `ignorePatterns`. Disable a single exception
with a reason that says why it needs a raw value:

```ts
// oxlint-disable-next-line @clipboard-health/no-raw-typography -- <reason>
```

`require-assign-inline-vars-contract` is opt-in. It reports a call to `assignInlineVars` from
`@vanilla-extract/dynamic` with fewer than two arguments. The one-argument form,
`assignInlineVars({ [vars.a]: x })`, compiles when a variable the styles read is left out, and the
unset variable fails silently in CSS. Declare the variables with `createThemeContract` and pass the
contract first, so `values` is typed against it:

```ts
// box.css.ts
export const boxVars = createThemeContract({ hoverBackground: null });

// box.tsx
<div style={assignInlineVars(boxVars, { hoverBackground: color })} />
```

Named, renamed and namespace imports are checked. A call with spread arguments is not reported.

`require-to-declared-error` is opt-in while services adopt oRPC. In a handler passed to oRPC's
`implement(...).handler()`, every `throw` in a branch that handles a failed `ServiceResult` must
throw `toDeclaredError({ errors, error })` from `@clipboard-health/api-nestjs`, or one of the
handler's `errors` constructors, so the response keeps the status the contract declares. The branch
may still `return`. The rule is syntactic: its file comment lists the conditions it recognizes and
the forms it skips. Enable it on controllers:

```ts
{
  files: ["**/*.controller.ts"],
  rules: { "@clipboard-health/require-to-declared-error": "error" },
},
```

`require-shared-pagination-links` is opt-in. It reports a `links` property set to a hand-written
`z.object({...})` with any of the keys `next`, `prev`, `nextCursor` or `prevCursor`, also when a
method such as `.optional()`, `.nullish()` or `.strict()` follows. Use `cursorPaginationLinks` instead:
import it from `@clipboard-health/json-api-nestjs` in `zod/v3` contracts, or from
`@clipboard-health/json-api-nestjs/v4` in `zod/v4` contracts. `cursorPaginationLinks` and
`cursorPaginationLinks.extend(...)` pass. The rule follows a `links` value to a `const` declared in
the same file, but not to a schema imported from another file. Enable it on contract package files:

```ts
{
  files: ["packages/contract-*/src/**/*.ts"],
  rules: { "@clipboard-health/require-shared-pagination-links": "error" },
},
```

### Zod imports in shipped code

`enforce-zod-imports` is opt-in for both Oxlint and ESLint. Enable it on the files you ship.
It checks static imports and re-exports in any file you select. It never requires a Zod reference.
Add these entries to `overrides` in order, adjusting the test patterns to match your project.

```ts
{
  files: ["**/src/**/*.ts", "**/src/**/*.tsx"],
  rules: {
    "@clipboard-health/enforce-zod-imports": [
      "error",
      { adapterFiles: ["src/zodAdapter.ts"] },
    ],
  },
},
{
  files: ["**/*.test.*", "**/*.spec.*", "**/__tests__/**"],
  rules: { "@clipboard-health/enforce-zod-imports": "off" },
},
```

- Use named bindings such as `import { z } from "zod/v4"`. A single default import in the
  worker app bundled all 40 locales and added **31 KiB gzip** compared with named imports.
  The rule also rejects namespace imports, aliases of the default export and side-effect-only
  imports from `zod/v4`.
- Keep runtime values from `zod` or `zod/v3` separate from `zod/v4`, `zod/v4/core`,
  `zod/v4/mini` and its alias `zod/v4-mini`. During the migration, the root `zod` entry point
  counts as v3. A v4 object containing a v3 field can type-check and then crash when it parses
  input.
- Omit `adapterFiles` unless a module must handle both engines. Each entry is an exact path
  relative to the lint working directory, with forward slashes. Adapters still need named v4
  bindings. Type-only imports and re-exports can cross engines in any file.

If declaration emit fails with TS2742 on a router or procedure, first give the exported value
an explicit type annotation, as backend-main does with `BackendMainContract`. If that is
impractical, add `import type { z as _z } from "zod/v4"` in the file that exports the value.
A side-effect import does not give TypeScript the binding it needs.

## Suppression policy

`suppression-policy` checks every `eslint-disable*`, `oxlint-disable*`, `@ts-ignore`, and
`@ts-expect-error` comment:

- It forbids suppressing the rules in `NEVER_SUPPRESS_RULES`: `no-debugger`,
  `typescript/no-explicit-any`, `typescript/no-unsafe-{argument,assignment,call,member-access,return}`,
  and `typescript/strict-boolean-expressions`. Aliases such as `@typescript-eslint/no-explicit-any`
  and `eslint/no-debugger` count. The list is fixed; repositories cannot remove rules from it.
- It requires `-- <reason>` on every other directive, and a reason after `@ts-expect-error`.
- It rejects generic reasons, such as a bare TypeScript error code, "legacy", "pre-existing
  complexity", or "Legacy code retains this existing lint violation". A reason that goes on to say
  why the code needs the exception passes.
- It forbids `@ts-ignore`, and any directive that disables `suppression-policy` or
  `unicorn/no-abusive-eslint-disable`.

Enable it with the `suppressionPolicy` preset from `@clipboard-health/oxlint-config`.

### `cb-check-suppressions`

A file-level `/* oxlint-disable @clipboard-health/suppression-policy */` silences the rule for the
whole file, including its report on that comment, and a repository with existing violations cannot
enable the rule yet. The `cb-check-suppressions` CLI covers both. It applies the same policy to
directives added or changed since the merge base, and also reports blanket disables. The rule
writes its findings to a file instead of reporting them to Oxlint, so no inline directive can
silence them. Existing directives are left alone, so it can run in CI before the rule is enabled.

```sh
npx cb-check-suppressions            # compares with the pull request base in GitHub Actions, else origin/HEAD
npx cb-check-suppressions --base origin/main
```

It compares the working tree, including uncommitted and untracked files, and respects the
repository's Oxlint `ignorePatterns`. It exits 1 on a violation. In GitHub Actions, check out with
`fetch-depth: 0` so it can find the merge base.

Both CLIs run from the lint root: the nearest directory from the working directory up to the Git top
level that holds an Oxlint configuration (`.oxlintrc.json`, `.oxlintrc.jsonc`, `oxlint.config.ts` or
`oxlint.config.mts`), else the top level. They resolve Oxlint and read its configuration there and
check only files under it, with paths relative to it. So in a monorepo whose packages each install
and configure Oxlint, run them from the package, as its npm scripts do.

## `cb-lint-ceilings`

Checks, tightens and generates `lint-ceilings.json`, the per-file upper bounds for count rules such
as `max-lines` and `complexity`. See
[Lint ceilings](../oxlint-config/README.md#lint-ceilings) in the config README.

## Deprecated `cbh-*` CLIs

`cbh-check-suppressions` and `cbh-lint-ceilings` are deprecated aliases for `cb-check-suppressions`
and `cb-lint-ceilings`. They print a deprecation notice to stderr and then behave identically. Move
to the `cb-*` names; the aliases will be removed in a future major version.

## `verify-package-declarations`

An emitted type such as `import("node_modules/zod/index.cjs").ZodObject` depends on the
publisher's install layout and can cost consumers type safety. The verifier checks the
declarations consumers actually install.

Install `@clipboard-health/oxlint-plugin` as a workspace **dev dependency**. Only the
verifier loads the TypeScript compiler API. It tries `@typescript/typescript6` first, then
`typescript` if it provides the API.

- With TypeScript 7, keep your current compiler and run `npm install -D @typescript/typescript6`
  in the workspace root. TypeScript 7 alone lacks the compiler API the verifier uses.
  Check `npx --no-install tsc --version` after a clean install. npm can link `tsc` to the
  transitive TypeScript 6 compiler. If that happens, use `node node_modules/typescript/bin/tsc`
  from the workspace root for builds that require TypeScript 7.
- With TypeScript 5.9 or 6.x, no extra install is needed. This includes a `typescript` alias
  such as `npm:@typescript/typescript6@6.0.2`.

In CI, build first, then check each publishable contract, flag and message package from the
repository root. Replace the example paths below with your workspace paths.

```sh
set -e
npx nx run-many -t build
npx --no-install verify-package-declarations packages/contract-example
npx --no-install verify-package-declarations packages/flag-example
npx --no-install verify-package-declarations packages/message-example
```

Pass the directory containing the publishable `package.json`. The verifier runs `npm pack` with
lifecycle scripts disabled, respecting `files` and ignore rules. It scans every packed `.d.ts`,
`.d.cts` and `.d.mts`, including internal files behind conditional and wildcard
`exports`. The packlist defines the scan even when a file has no public export. The verifier
does not validate the export map itself. If a lifecycle script changes the package, check the
final tarball directly.

```sh
npx --no-install verify-package-declarations ./example-1.0.0.tgz --json
```

The command exits 1 if there are no declarations or if it finds any of the following in imports,
re-exports, `import()` types, `require` references or triple-slash directives.

- Filesystem leaks including absolute paths, backslashes, `node_modules`, `.pnpm` or protocols.
- Relative imports or reference paths that escape the package or fail to resolve in the archive.
- Bare imports absent from both `dependencies` and `peerDependencies`. Repeat `--allow` for
  exact exceptions such as `--allow node` for a consumer-provided `/// <reference types="node" />`.
- Zod imports outside `zod`, `zod/v3`, `zod/v4`, `zod/v4/core`, `zod/v4/mini`, `zod/mini` and
  `zod/locales`. Exceptions cannot bypass path, protocol (including `node:`) or Zod restrictions.

A clean scan exits 0. Invalid arguments, unreadable input or a missing compiler API exit 2.
The JSON report matches the programmatic API. Each finding includes the file, one-based
line, specifier and reason.

```ts
import { verifyPackageDeclarations } from "@clipboard-health/oxlint-plugin";

const report = await verifyPackageDeclarations({
  packagePath: "packages/contract-example",
  allowedSpecifiers: ["node"],
});
if (!report.passed) {
  throw new Error(JSON.stringify(report));
}
```

Retire `require-zod-import-in-contracts` in a repository once this check runs in CI for its
contract, flag and message packages. A build failure such as TS2742 still needs a portable
type annotation on the exported router or procedure.

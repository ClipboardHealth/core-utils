# @clipboard-health/oxlint-config <!-- omit from toc -->

Shared [Oxlint](https://oxc.rs/docs/guide/usage/linter) configuration for Clipboard Health repositories.

## Table of contents <!-- omit from toc -->

- [Install](#install)
- [Usage](#usage)
- [Fast runs](#fast-runs)
- [Strict presets](#strict-presets)
- [Suppression policy](#suppression-policy)
- [Lint ceilings](#lint-ceilings)
- [Categories](#categories)
- [What is shared](#what-is-shared)
- [Intentionally disabled rules](#intentionally-disabled-rules)

## Install

```bash
npm install @clipboard-health/oxlint-config
```

The config package includes `@clipboard-health/oxlint-plugin` for presets that use Clipboard Health
custom rules.

Repositories using the `frontend` preset must also install `oxlint-plugin-react-doctor >= 0.9.12`.

Repositories using the `typeAware` preset must also install `tsrs >= 0.21.0-ts7.1.0-beta` (or a `7.1.0-beta.tsrsN` prerelease, which oxlint >= 1.95.0 requires), which provides the `tsrs-lint` backend for `oxlint --type-aware`.

Requires `oxlint >= 1.92.0`: older oxlint versions cannot find the `tsrs-lint` backend, and the config references rules they do not register, which fails config parsing outright.

## Usage

Use the package's TypeScript helper when a repo needs additive composition. Oxlint's built-in `extends` is useful for simple inheritance, but it does not let a repo safely append shared `plugins`, `overrides`, and similar array fields without re-specifying the shared values.

### TypeScript config

Create an `oxlint.config.ts` in your repo root:

```ts
import {
  base,
  createOxlintConfig,
  customRules,
  typeAware,
  vitest,
} from "@clipboard-health/oxlint-config";
import { defineConfig } from "oxlint";

export default defineConfig(
  createOxlintConfig({
    localConfig: {
      categories: {
        correctness: "error",
        nursery: "off",
        pedantic: "error",
        perf: "error",
        restriction: "error",
        style: "off",
        suspicious: "error",
      },
      ignorePatterns: [".agents", "coverage/", "node_modules/"],
      options: {
        denyWarnings: true,
        typeAware: true,
        typeCheck: true,
      },
      rules: {
        "vitest/require-test-timeout": "off",
      },
      settings: {
        node: {
          version: ">=24.14.1",
        },
      },
    },
    presets: [base, customRules, typeAware, vitest],
  }),
);
```

Available presets:

- `base`
- `contractFixtures`
- `customRules`
- `fast` (see [Fast runs](#fast-runs))
- `frontend`
- `react`
- `jest`
- `strict` and `strictTypeAware` (opt in; see [Strict presets](#strict-presets))
- `suppressionPolicy` (opt in; see [Suppression policy](#suppression-policy))
- `typeAware`
- `vitest`

Merge behavior:

- `plugins`, `jsPlugins`, `overrides`, and `ignorePatterns` append in order
- `rules`, `settings`, `options`, `categories`, `env`, and `globals` merge left-to-right
- `localConfig` always wins over preset values when keys conflict

For React applications, compose the standalone `frontend` policy with the repository's test runner:

```ts
import { createOxlintConfig, frontend, typeAware, vitest } from "@clipboard-health/oxlint-config";
import { defineConfig } from "oxlint";

export default defineConfig(
  createOxlintConfig({
    localConfig: {
      ignorePatterns: ["coverage/"],
    },
    presets: [frontend, typeAware, vitest],
  }),
);
```

Keep repository architecture rules, import restrictions, and additional JavaScript plugins in
`localConfig`.

`base` is the organization-wide general JavaScript and TypeScript policy. `frontend` is the
standalone frontend application policy, including React, accessibility, and browser-facing
JavaScript rules. `typeAware` contains rules that require Oxlint's `--type-aware` mode, and `vitest`
adds the complete Vitest policy. Keep repository-specific exceptions in `localConfig`.

`frontend` registers the built-in `react`, `jsx-a11y`, `import`, `oxc`, `typescript`, and
`unicorn` plugins. `typeAware` registers `typescript`, including when composed with another
plugin preset without `base`.

> [!IMPORTANT]
> Upgrading from versions that omitted these plugin registrations can expose existing lint
> violations. Run normal and type-aware lint when upgrading, and allow enough CI runner memory
> for the newly active type-aware analysis. Existing repo-local registrations can remain.

### JSON config

Create an `.oxlintrc.json` in your repo root:

```json
{
  "$schema": "./node_modules/oxlint/configuration_schema.json",
  "extends": ["./node_modules/@clipboard-health/oxlint-config/src/base.json"],
  "categories": {
    "correctness": "error",
    "nursery": "off",
    "pedantic": "error",
    "perf": "error",
    "restriction": "error",
    "style": "off",
    "suspicious": "error"
  },
  "ignorePatterns": [".agents", "coverage/", "node_modules/"],
  "options": {
    "denyWarnings": true,
    "reportUnusedDisableDirectives": "error",
    "typeAware": true,
    "typeCheck": true
  },
  "settings": {
    "node": {
      "version": ">=24.14.1"
    }
  }
}
```

Use JSON only when simple inheritance is enough. JSON `extends` still works for shared presets, but repo-local array fields like `plugins` and `overrides` will not get the additive merge behavior provided by `createOxlintConfig`.

For repos using Vitest, extend from `vitest.json` instead of `base.json` to include the vitest plugin and rules:

```json
{
  "extends": ["./node_modules/@clipboard-health/oxlint-config/src/vitest.json"]
}
```

Override shared rules as needed:

```json
{
  "extends": ["./node_modules/@clipboard-health/oxlint-config/src/base.json"],
  "rules": {
    "no-console": "off"
  }
}
```

## Fast runs

`base` and `frontend` enable `reportUnusedDisableDirectives: "error"`, which flags `oxlint-disable`
and `eslint-disable` comments that no longer suppress anything. The default config is therefore the
slow one. The option is only accurate on the full, type-aware run: without type information,
`typescript/*` rules cannot fire, so their directives look unused. The `fast` preset extends the
default by setting the option to `"off"` for quick non-type-aware local and editor runs.

| Config                         | `options.reportUnusedDisableDirectives` | Use for                                    |
| ------------------------------ | --------------------------------------- | ------------------------------------------ |
| default (`base` or `frontend`) | `"error"`                               | The full type-aware lint run and CI        |
| default + `fast`               | `"off"`                                 | Quick non-type-aware local and editor runs |

`fast` sets nothing else, so the two configs are otherwise identical. Compose it last in `presets`;
`localConfig` still wins if a repository sets the option itself.

A repository keeps its rules in `oxlint.config.ts` and derives the fast config from it, so there is
one place to edit rules:

```ts
// oxlint.config.ts
import { base, createOxlintConfig, typeAware } from "@clipboard-health/oxlint-config";
import { defineConfig } from "oxlint";

export default defineConfig(
  createOxlintConfig({
    presets: [base, typeAware],
  }),
);
```

```ts
// oxlint.config.fast.ts
import { fast } from "@clipboard-health/oxlint-config";
import { defineConfig } from "oxlint";

import defaultConfig from "./oxlint.config.ts";

export default defineConfig({ extends: [defaultConfig], ...fast });
```

```json
{
  "scripts": {
    "lint": "oxlint --type-aware --type-check",
    "lint:fast": "oxlint --config oxlint.config.fast.ts"
  }
}
```

`lint` loads `oxlint.config.ts` and runs the type-aware rules with unused-directive reporting.
`lint:fast` selects the fast config and omits `--type-aware`, so the `typeAware` preset's rules do
not run. Keep `typeAware` and `typeCheck` out of the config options and on the `lint` command line,
as above, so the fast config does not need to override them.

The JSON `extends` entry point `base.json` includes the option; set
`options.reportUnusedDisableDirectives` to `"off"` after extending it for a fast config.

## Strict presets

These rules catch real bugs but fire often in legacy code, so they are opt-in. Adopt them per
repository: add the presets, then suppress existing violations inline in the same change so new
code meets the bar.

| Preset            | Rule                                                   | Catches                                                                                                                                                                                                                                                                                                                                   |
| ----------------- | ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `strict`          | `@clipboard-health/no-ambiguous-positional-parameters` | Two or more positional parameters where two share a type (callers can swap them) or one is a boolean (unreadable at call sites). A function with a single parameter is exempt, and so are test files, methods whose parameters all carry decorators (NestJS `@Headers`, `@Param`), and `use` in a class that implements `NestMiddleware`. |
| `strictTypeAware` | `typescript/strict-boolean-expressions`                | Truthiness checks on numbers and enums, where `0` reads as missing. Strings stay allowed: treating `""` as missing is usually intended.                                                                                                                                                                                                   |

```ts
presets: [base, customRules, strict, typeAware, strictTypeAware, vitest],
```

Give each suppression a reason: `// oxlint-disable-next-line <rule> -- <reason>`.

`typescript/strict-boolean-expressions` is on the [suppression policy](#suppression-policy)'s
never-suppress list, so a repository that also enables `suppressionPolicy` must fix its violations
instead of suppressing them.

## Suppression policy

The `suppressionPolicy` preset enables `@clipboard-health/suppression-policy`: every lint
suppression needs a specific `-- <reason>`, and the rules in `NEVER_SUPPRESS_RULES` (`any`, the
`typescript/no-unsafe-*` family, `strict-boolean-expressions`, `no-debugger`) cannot be suppressed.
See the [plugin README](../oxlint-plugin/README.md#suppression-policy) for the full policy. It is
opt in; no other preset enables it.

Until a repository's existing directives comply, run `cb-check-suppressions` from
`@clipboard-health/oxlint-plugin` in CI. It holds directives added or changed since the merge base to
the policy and needs no baseline. Once the backlog is zero, add the preset:

```ts
presets: [base, customRules, suppressionPolicy, typeAware, vitest],
```

Then assert in the repository's Oxlint configuration test that the policy stays on:

```ts
import { checkNeverSuppressRules } from "@clipboard-health/oxlint-config";

assert.deepEqual(
  checkNeverSuppressRules({ cwd: REPOSITORY_ROOT, directory: "src" }).unenforcedRules,
  [],
);
```

`checkNeverSuppressRules` lints a uniquely named probe `.ts` file written directly in `directory`
with the repository's own Oxlint and configuration. It fails if the rule is turned off, or if an
override disables it for that file. It does not detect overrides that match only other file
extensions, such as `*.tsx`, or other paths. Call it for each directory that must enforce the
policy.

## Lint ceilings

`lint-ceilings.json` holds per-file upper bounds for count rules such as `max-lines` and
`complexity`, so a repository can keep strict defaults while existing large or complex files stay
as they are. A listed file may shrink but not grow. Pull requests don't edit the file: the
`cb-lint-ceilings check` CLI blocks growth, and a weekly bot PR lowers stale values. This avoids
the merge conflicts of exact-count baselines.

```json
{
  "version": 1,
  "rules": {
    "complexity": {
      "src/modules/users/user-manipulation.service.ts": 58
    },

    "max-lines": {
      "src/app/lib/analytics/events.ts": 2802,

      "src/app/redesign/Login/Login.tsx": 3264
    }
  }
}
```

- Keys under `rules` are canonical Oxlint rule names: `complexity`, `import/max-dependencies`,
  `max-depth`, `max-lines`, `max-lines-per-function`, `max-nested-callbacks`, `max-params` and
  `max-statements`. Aliases such as `eslint/max-lines` are rejected. JavaScript plugin rules
  aren't supported yet: `oxlint --print-config` omits their options, so the CLI can't measure
  them against the configured default.
- Paths are relative to the directory that holds `lint-ceilings.json` and `oxlint.config.ts`: the
  repository root, or the package in a monorepo whose packages each configure Oxlint. For
  per-function rules such as `complexity`, the value is the file's largest function value,
  because Oxlint overrides apply to whole files.
- The layout is canonical: rules and paths sorted, a blank line between entries. `init` and
  `tighten` write it, and `check` fails on any other layout.

### Configure

Pass the parsed file to `createOxlintConfig`:

```ts
import { base, createOxlintConfig, typeAware, vitest } from "@clipboard-health/oxlint-config";
import { defineConfig } from "oxlint";

import ceilings from "./lint-ceilings.json" with { type: "json" };

export default defineConfig(createOxlintConfig({ ceilings, presets: [base, typeAware, vitest] }));
```

The factory appends one override per listed file after every preset and local override. Oxlint
applies the last matching override, so a ceiling listed before a later glob override, such as a
higher `max-lines` for test files, would be ignored. Each ceiling override also carries the severity and
options the file otherwise gets, such as `skipComments`, because an override replaces a rule's
options. It skips files where the rule is off, so a ceiling never turns a rule back on. The factory
assumes `oxlint.config.ts` and `lint-ceilings.json` sit in the same directory.

### Commands

`cb-lint-ceilings` ships in `@clipboard-health/oxlint-plugin`, a dependency of this package. It
measures with the repository's own Oxlint and configuration, with ceilings ignored, so its numbers
match the linter's. It reads the root configuration through `oxlint --print-config`, which drops
rule options inherited through `extends` (Oxlint 1.91). Build the root `oxlint.config.ts` with
`createOxlintConfig`, not `extends`, so options such as `max` survive.

```sh
npx cb-lint-ceilings init                 # one entry per file above its default, all supported rules
npx cb-lint-ceilings init --rule complexity
npx cb-lint-ceilings check                # in CI; locally compares with the merge base of origin/HEAD
npx cb-lint-ceilings check --base origin/main
npx cb-lint-ceilings tighten              # weekly, on the default branch
```

`check` looks at changed files that have a ceiling and lints their base and current versions. It
fails when:

- a listed file's value grew, even if it is still under its ceiling. For per-function rules, it
  fails when the file's largest value grew or the total excess over the default grew. Splitting a
  function at 40 into two at 25 passes (excess 20 → 10), while a new function at 22 in a listed
  file fails even though the file's largest value is unchanged.
- an entry was added or raised. An entry that follows its file's rename at the same or a lower
  value is not an addition.

Stale-high values, entries for deleted files or files now within the default, and lowered or
removed entries all pass. `--allow-increases` reports increases without failing: pass it from CI
only when an increase is approved.

### CI

Run `check` as its own small job, on an ephemeral runner, with the default merge-commit checkout.
In GitHub Actions, `check` compares a pull request's merge commit with its first parent and a
merge-queue commit with the queue's base (`merge_group.base_sha`). `fetch-depth: 2` covers pull
requests and merge or squash queues; a rebase queue needs depth of at least the pull request's
commit count plus one. Any other checkout, such as the pull request head, falls back to the merge
base with the pull request base and needs that history:

```yaml
lint-ceilings:
  runs-on: [self-hosted, cb-ephemeral-8-cores]
  steps:
    - uses: actions/checkout@v6
      with:
        fetch-depth: 2
        persist-credentials: false
    # Install the repository's dependencies, then:
    - run: npx cb-lint-ceilings check
```

There is no shared approval workflow yet. A repository that wants a reviewed path for raises can
compute approval in its own workflow, for example from a review by a named team, and then pass
`--allow-increases`.

Copy the [weekly tighten workflow template](../oxlint-plugin/templates/tighten-lint-ceilings.yml)
to keep values current. It runs `tighten` on the default branch, opens or updates a `chore/tighten-lint-ceilings`
PR, enables auto-merge and requests reviewers. The job that installs dependencies holds no write
token, and the job that pushes installs nothing.

## Categories

This config is tuned for agent-written code: enforce rules that prevent bugs or help agents work faster, ignore rules that only encode human style preferences. Categories are applied as a denylist (enable the category, then disable individual rules that are noise) rather than an allowlist, so new bug-catching rules in a category are adopted automatically as oxlint ships them.

| Category                            | Setting | Why                                                                                                                                                                                                                                                                          |
| ----------------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `correctness`, `suspicious`, `perf` | `error` | Likely bugs and performance problems.                                                                                                                                                                                                                                        |
| `restriction`                       | `error` | Carries high-value guardrails: `typescript/no-explicit-any`, `typescript/no-non-null-assertion`, `no-var`, `unicorn/no-abusive-eslint-disable`.                                                                                                                              |
| `pedantic`                          | `error` | Carries `eqeqeq`, the `typescript/no-unsafe-*` family, `typescript/no-misused-promises`, `typescript/switch-exhaustiveness-check`, `array-callback-return`.                                                                                                                  |
| `style`                             | `off`   | Idiomatic/consistency rules with no bug-prevention value. Rules kept are opted back in explicitly: deliberate consistency picks (`curly`, `no-else-return`) plus bug/security rules oxlint files under `style` (`no-new-func`, `guard-for-in`, `import/no-mutable-exports`). |
| `nursery`                           | `off`   | Rules still under development; too unstable for agent-written code.                                                                                                                                                                                                          |

`style` and `nursery` are off, not denylisted, because their future rules are noise rather than signal — there is nothing worth adopting automatically. Every `style` rule kept is therefore listed explicitly in `base.json`.

## What is shared

The package includes:

- **`base.json`**: the backwards-compatible JSON preset for simple `extends` usage
- **`vitest.json`**: extends `base.json` with the vitest plugin and rules for JSON `extends` usage
- **`base` preset**: shared plugins, rules, and overrides exported for TypeScript composition
- **`frontend` preset**: shared frontend JavaScript, React Doctor, React, and JSX accessibility policy
- **`typeAware` preset**: rules that require Oxlint's type-aware execution mode
- **`react`, `jest`, `vitest` presets**: additive plugin presets for common repo types
- **`contractFixtures` preset**: warning-level enforcement that MSW, Playwright, and exported mock
  fixtures are parsed by producer-owned contract response schemas
- **`customRules` preset**: registers the ESLint-independent Clipboard plugin and reproduces the
  shared controller, module, contract, cross-contract-import, and contract-package-test enforcement
  scopes. Set rule
  options, such as the controller rule's
  [`forbidTsRestHandler`](https://github.com/ClipboardHealth/core-utils/tree/main/packages/eslint-plugin/src/lib/rules/enforce-contract-in-controllers),
  with a local override
- **`createOxlintConfig`**: helper for composing presets with repo-local config

## Switch fallback policy

`typescript/switch-exhaustiveness-check` remains an error with
`considerDefaultExhaustiveForUnions: true`. An explicit `default` defines the policy for unmatched
values: rejecting them, returning an optional result, or applying a fallback can all be intentional.
This also permits defaults for legacy values that runtime data contains but TypeScript does not
represent. The rule still reports omitted union members when a switch has no default.

This is a deliberate tradeoff: adding a union or enum member does not trigger a diagnostic at a
switch that already has a default. Repositories or closed dispatchers that need every new member
reviewed can opt into `considerDefaultExhaustiveForUnions: false` with a local rule override. Keep
runtime fallbacks where their contracts need them; do not introduce throws merely to satisfy a lint
check. An explicit default does not prove that its business policy is correct.

Requiring repeated empty labels before a fallback conflicts with `unicorn/no-useless-switch-case`
and makes `complexity` count those labels as extra paths. Both guards remain enabled. See the
[upstream option documentation](https://typescript-eslint.io/rules/switch-exhaustiveness-check/#considerdefaultexhaustiveforunions)
for the stricter future-member behavior. Upgrade to a published package release before removing a
consumer's local rule disable.

## Intentionally disabled rules

`base.json` cannot hold comments, so the reasoning for non-obvious "off" entries lives here (audited against clipboard-health on oxlint 1.60, 2026-06-11):

- **`no-throw-literal` (TypeScript files only)**: `typescript/only-throw-error` replaces this syntax-only rule and uses types to recognize Error values. The base rule can reject deferred Error values held in typed variables. [The upstream replacement guidance](https://typescript-eslint.io/rules/only-throw-error/) requires disabling the base rule to avoid incorrect diagnostics. The override covers `.ts`, `.tsx`, `.mts`, and `.cts`; JavaScript retains `no-throw-literal`, and TypeScript retains `only-throw-error` for real non-Error throws. Run type-aware lint in CI. After upgrading to a published release with this override, consumers can remove a repository-wide `no-throw-literal: off`; an explicit matching local file override can opt back into the syntax-only rule.
- **`typescript/strict-void-return`**: TypeScript deliberately permits a value-returning function where a `void` callback is expected, because the caller discards the result. This supports ordinary `forEach` callbacks that call `Set.add`, `Map.set`, or `Array.push`, and callback APIs that return a synchronous handle. The rule rejects those valid uses; its `allowReturnAny` option only relaxes `any` returns. Keep `no-misused-promises` and `no-floating-promises` enabled for async misuse. TypeScript still rejects a value returned from a function explicitly declared to return `void`.
- **`typescript/no-unnecessary-template-expression`**: simplifying string expressions inside template literals is a style preference. Explicit string normalization and string-enum formatting are allowed. Keep `restrict-template-expressions` and `no-base-to-string` enabled to detect unsafe interpolation instead.
- **`typescript/no-unnecessary-type-conversion`**: removing `Number`, `String`, `Boolean`, or `.toString()` conversions based on a declared type is a style preference. At boundaries where runtime data does not match its declared type, removal can change the value or its type. Explicit coercion is allowed; it does not replace runtime schema validation or the unsafe-operation guards.
- **`typescript/no-unnecessary-boolean-literal-compare`**: comparisons such as `value === true`, `value === false`, and `value !== false` can encode an explicit boundary policy even when a static type says `boolean`. At runtime, feature-flag providers and persisted records can still supply non-boolean, missing, or nullable values; simplifying these comparisons changes how those values are handled. Keep the comparisons intact and turn off this redundancy diagnostic in both shared presets. The tradeoff is losing the warning for comparisons over validated booleans; other type-aware correctness and unsafe-operation rules remain enabled.
- **`typescript/no-useless-default-assignment`**: a required static type does not prove that runtime data contains the field. Removing an initializer can change the value when database records, API responses, feature flags, or session payloads are incomplete. Keep these runtime defaults; this rule only signals a default that appears unreachable by its type. Disabling it accepts losing that redundant-code signal in validated code so defensive defaults remain available at unvalidated boundaries. The compiler and other type-aware correctness and unsafe-operation rules remain enabled.
- **`no-extra-boolean-cast`**: `Boolean(value)` in a condition makes numeric and enum truthiness explicit. Removing it is runtime-equivalent for an ordinary condition, but reintroduces the `typescript/strict-boolean-expressions` diagnostic because that rule rejects implicit numeric or enum truthiness. Treating the explicit conversion as redundant style conflicts with that type-aware policy; keep the strict boolean guard and leave this stylistic rule off in both the base and standalone frontend presets.
- **`typescript/no-invalid-void-type`**: valid completion APIs use generic calls such as `Promise.withResolvers<void>()` and `http.get<void>()`. Even with `allowInGenericTypeArguments: true`, the rule rejects call-expression type arguments; this restriction is inherited from typescript-eslint, rather than an Oxlint port difference. Changing these APIs to `undefined` can change their public signatures: a `void` resolver permits `resolve()` without an argument. Keep the other TypeScript correctness and unsafe-operation guards enabled.
- **`typescript/consistent-return`**: optional lookups and filtered callbacks legitimately mix bare returns with value returns; the rule also reports catch paths that call a declared `never` helper. Its `treatUndefinedAsUnspecified` option changes how explicit `undefined` is classified, rather than recognizing these contracts. [Upstream recommends](https://typescript-eslint.io/rules/consistent-return/) TypeScript's `noImplicitReturns` compiler option instead. Enable that option and run compiler checks in CI; `strict` alone does not enable it. Repositories without that compiler guard must keep an explicit local `"typescript/consistent-return": "error"` until they adopt a replacement. `array-callback-return` remains enabled for missing callback results. Existing suppressed return-type errors and ambiguous fallthrough contracts remain code debt.
- **`typescript/no-unsafe-enum-comparison`**: named constants such as HTTP statuses are compared with wire numbers and serialized strings. The shared TypeScript guidance also prefers const objects over enums. This rule instead requires matching nominal enum types, rejecting those boundary comparisons and input validation. Disabling it also permits matching raw enum literals: it does not enforce using a named member in that case. The compiler still rejects incompatible distinct enums and out-of-range literals; it does not replace every check this rule can make. Repositories that require nominal enum identity can explicitly set this rule to `"error"` in `localConfig.rules`. The [upstream guidance](https://typescript-eslint.io/rules/no-unsafe-enum-comparison/#when-not-to-use-it) describes this tradeoff; the rule has no configuration option for scalar-boundary comparisons. Other enum guards, including duplicate-value detection, remain enabled.
- **`typescript/consistent-type-imports`**: oxlint's port is not `emitDecoratorMetadata`-aware (even type-aware with the flag in the tsconfig chain), so it flags NestJS constructor-injected classes as type-only. Applying its fix converts DI tokens to `import type`, which SWC erases from `design:paramtypes` metadata, breaking injection at runtime. Do not enable in NestJS repos until oxlint matches typescript-eslint's decorator handling.
- **`jest/no-confusing-set-timeout`** (jest preset): false-positive explosion — when a jest setup file calls `jest.setTimeout`, the rule flags spec files that contain no `setTimeout` call at all (265k diagnostics across 764 clean files). The vitest preset carries no `jest/*` keys at all: under oxlint ≥1.68 with only the vitest plugin enabled, `jest/*` config keys are silently ignored, and jest-plugin-only rules (such as this one and `jest/prefer-ending-with-an-expect`) cannot fire — `vitest/no-confusing-set-timeout` is not a registered rule name, so an "off" entry for it fails config parsing.
- **`import/no-named-as-default` / `import/no-named-as-default-member`**: low signal; they flag legitimate default-export import patterns far more often than real mistakes (870 hits, ~0 bugs).
- **`vitest/no-conditional-in-test`** (vitest preset): the rule treats every conditional inside a test, including nested mock callbacks and table-driven input construction, as a violation. Stateful fakes, concurrency barriers, and conditional fixture properties need branches without weakening the assertions. The rule has no option to distinguish these cases; extracting the same branches into helpers only hides them from its test-ancestor heuristic. Keep `vitest/expect-expect`, `vitest/valid-expect`, and `vitest/require-to-throw-message` enabled to check assertions.
- **`prefer-destructuring`**: style preference with no bug-prevention value; not worth the churn as an agent guardrail.

The following were turned off after an audit of 13 consumer repos (repo-local `"off"` entries, inline disable comments, and a run of the plain `base` + `vitest` presets on 7 repos, 2026-10-14):

- **`no-await-in-loop`**: sequential awaits are usually intentional (rate limits, Mongo sessions, ordering). The rule pushes agents toward `Promise.all`, which can cause concurrency bugs. It had 1,007 inline disables across 9 repos.
- **`node/no-process-env`**: off locally in 8 of 13 repos. Repos that centralize configuration can turn it back on.
- **`oxc/no-map-spread`**: a micro-optimization. Its suggested fix mutates with `Object.assign`.
- **`unicorn/consistent-function-scoping`**: moving closures to module scope often makes code harder to read.
- **`unicorn/no-useless-undefined`**: conflicts with TypeScript signatures that need an explicit `undefined`.
- **Stylistic, in the restriction category**: `no-plusplus`, `typescript/explicit-member-accessibility`, `typescript/no-import-type-side-effects`, `unicorn/import-style`.

The same audit removed the explicit opt-ins for `typescript/array-type` and `unicorn/filename-case`. They are `style` rules, so the `style` category now keeps them off.

When adopting the callback and coercion defaults, first upgrade to a published release containing them, then remove redundant local `off` entries for `typescript/strict-void-return`, `typescript/no-unnecessary-template-expression`, and `typescript/no-unnecessary-type-conversion`. Repositories that require these stricter conventions can opt back in with local `error` overrides. Keep `no-misused-promises` and `no-floating-promises` enabled: allowing discarded synchronous results does not permit unhandled async failures. Keep `restrict-template-expressions` and `no-base-to-string` enabled for unsafe interpolation.

The test-file override in `base.json` disables the `typescript/no-unsafe-*` family, `unbound-method`, `no-non-null-assertion`, and `restrict-template-expressions` for test files: mocks, `expect.any`, and `createMock` make these rules ~90% noise in tests (mirrors the long-standing eslint-config override), while keeping them enforceable for production code. The JSON Vitest preset extends `base.json`, but the exported TypeScript `vitest` preset loader reads only its plugins and rules. The exported preset therefore carries the same `typescript/unbound-method: off` rule for the base test-file globs. A later `localConfig` can still turn the rule back on for selected tests.

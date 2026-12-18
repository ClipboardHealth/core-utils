# require-zod-import-in-contracts

Require a Zod reference in contracts and routers so TypeScript can emit portable declarations.
Oxlint and ESLint share this rule.

## Motivation

This rule prevents a silent type-safety regression caused by a TypeScript declaration-emit pitfall.

### The v3 declaration bug

When TypeScript emits a `.d.ts` for a contract file, it has to write the inferred type of every exported value into the declaration. For a contract like `initContract().router({ list: { responses: { 200: someZodSchema } } })`, that inferred type embeds the underlying zod types (`ZodObject<...>`, `ZodString`, etc.) — even when `z` is never referenced in the source file directly.

To express those zod types in the emitted `.d.ts`, TypeScript needs a **module specifier** for `"zod"`. It picks one by walking a priority list:

1. **Reuse a source-level reference** to `"zod"` in the file being emitted. Any top-level `import` or re-export with `"zod"` as the source counts — even a side-effect `import "zod"` with no local binding. TypeScript reuses that clean specifier in every inline `import("zod").ZodXxx<...>` it writes, and downstream consumers resolve them correctly.
2. **Synthesize a specifier from the resolved file path.** This is the fallback path. With `module: "nodenext"` and zod 3.25's dual-package layout, the resolved file is `node_modules/zod/index.cjs` — and TypeScript emits the malformed inline import `import("node_modules/zod/index.cjs").ZodObject<...>`. That specifier resolves for no consumer, so every type that references it silently collapses to `any`.

TypeScript specifier synthesis is strictly per-file. The fact that a sibling file (e.g. one this contract imports schemas from) has `import { z } from "zod"` is invisible to the contract file's emit. Each contract file must reference zod in its own scope.

This regression is silent — `tsc` does not error, downstream consumers don't get a compile failure, they just get `any` everywhere they expected typed responses. It was first observed when `@clipboard-health/contract-backend-main`'s `shiftV3.contract.ts` shipped a `.d.ts` with 441 leaked `import("node_modules/zod/index.cjs")` paths, breaking `shiftClient.list()`'s response type for `worker-app-bff`. See ACT-4870.

## Rule Details

The rule recognizes top-level imports and re-exports from `zod`, `zod/v3` and `zod/v4`.
A file may use values from one engine. During the migration, both `zod` and `zod/v3` select v3.
Type-only declarations and individual `type` specifiers can reference either engine. The check
covers static declarations, including re-exports.

### Zod v4

Use named imports. Default and namespace imports can bundle every locale. A side-effect import
alone gives the declaration emitter no binding to reference and can leave TS2742 unresolved.

```typescript
// A schema module
import { z } from "zod/v4";

export const id = z.string();
```

```typescript
// src/contract/index.ts
import { oc } from "@orpc/contract";
import type { z as _z } from "zod/v4";

import { accounts } from "./accounts";

export const contract = oc.router({ accounts });
```

The type-only binding lets TypeScript name the inferred types without adding a runtime import
or exporting Zod from the contract. These imports each fail the rule:

```typescript
import z from "zod/v4";
import * as schemas from "zod/v4";
import { default as validator } from "zod/v4";
import "zod/v4";
```

### Zod v3 examples

#### ❌ Incorrect

```typescript
// my.contract.ts
import { initContract } from "@ts-rest/core";

import { createDto, createResponse } from "./create.contract";
import { listQuery, listResponse } from "./list.contract";

export const myContract = initContract().router({
  create: {
    method: "POST",
    path: "/x",
    body: createDto,
    responses: { 201: createResponse },
  },
  list: {
    method: "GET",
    path: "/x",
    query: listQuery,
    responses: { 200: listResponse },
  },
});
```

The schemas come from sibling files that import zod, but this file's own emit will still leak the `node_modules/zod/...` path.

#### ✅ Correct (zod used at source level)

```typescript
import { initContract } from "@ts-rest/core";
import { z } from "zod";

export const fooSchema = z.object({ id: z.string() });

export const fooContract = initContract().router({
  get: { method: "GET", path: "/foo", responses: { 200: fooSchema } },
});
```

#### ✅ Correct (side-effect import when zod isn't used at source level)

```typescript
import { initContract } from "@ts-rest/core";
import "zod";

import { createDto, createResponse } from "./create.contract";
import { listQuery, listResponse } from "./list.contract";

export const myContract = initContract().router({
  create: {
    method: "POST",
    path: "/x",
    body: createDto,
    responses: { 201: createResponse },
  },
  list: {
    method: "GET",
    path: "/x",
    query: listQuery,
    responses: { 200: listResponse },
  },
});
```

For v3, the side-effect `import "zod"` form introduces no local binding, so neither `noUnusedLocals` (TypeScript compiler) nor `@typescript-eslint/no-unused-vars` (ESLint) flags it. It also doesn't expand the package's public export surface. **Prefer this form when zod isn't referenced at source level.**

#### ✅ Also correct (re-export form)

```typescript
import { initContract } from "@ts-rest/core";

import { createDto, createResponse } from "./create.contract";

export { z } from "zod";

export const myContract = initContract().router({
  create: {
    method: "POST",
    path: "/x",
    body: createDto,
    responses: { 201: createResponse },
  },
});
```

The re-export form is functionally equivalent for declaration emit but adds `z` to whatever the package's barrel re-exports. Prefer the side-effect form above unless you explicitly want to re-export `z`.

### Why a bare `import { z } from "zod"` doesn't work

A bare `import { z } from "zod"` with `z` unused at source level fails the build with `error TS6133: 'z' is declared but its value is never read.` That's `noUnusedLocals` at the TypeScript compiler level, which `// eslint-disable-next-line` cannot suppress. You'd have to stack `// @ts-expect-error TS6133` on top of the eslint-disable — strictly worse than either of the correct forms above.

## Configuration

The default scope (`"contracts"`) requires a reference in every matched file. The shared configs
select `*.contract.ts`. To include routers and apply the import restrictions across shipped code,
add the [source override](../../../../../oxlint-plugin/README.md#zod-imports-in-shipped-code)
after the shared overrides.

With `scope: "source"`, the rule checks imports in all matched files. It requires a reference in:

- `*.contract.ts` files
- oRPC modules under `src/contract/**/*.ts`, including `index.ts` barrels
- `*.router.ts` files and modules calling `.router()` under `packages/contract-*/src/`, including
  ts-rest routers in `src/lib/contracts/contract.ts` and feature-level `index.ts` files

Use `adapterFiles: ["src/zodAdapter.ts"]` for files that must import values from both engines.
Each path is relative to the lint working directory and uses forward slashes. Entries match
exact files. Listed adapters still need named v4 imports.

## When to Disable

This rule should generally not be disabled. The cost of the missing import is silent `any` collapse in downstream consumers, which is hard to detect because it does not produce a compile error. If you have a genuinely unusual case where the file is a `.contract.ts` but contains no inferred types that reference zod, you can disable with:

```typescript
/* eslint-disable @clipboard-health/require-zod-import-in-contracts */
```

## Related

- ACT-4870 (root cause investigation and per-file workaround)
- [`shiftV3.contract.ts` fix in `clipboard-health#25570`](https://github.com/ClipboardHealth/clipboard-health/pull/25570)

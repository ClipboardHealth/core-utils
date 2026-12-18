import { RuleTester } from "oxlint/plugins-dev";

import rule from "./index";

RuleTester.describe = (name, run) => {
  describe(name, () => {
    run();
  });
};
RuleTester.it = it;

const ruleTester = new RuleTester({
  languageOptions: {
    parserOptions: { lang: "ts" },
    sourceType: "module",
  },
});

const sourceOptions = [{ scope: "source" }];
const adapterOptions = [{ scope: "source", adapterFiles: ["src/bridge.ts"] }];
const mixed = 'import { z as legacy } from "zod/v3"; import { z } from "zod/v4";';

ruleTester.run("require-zod-import-in-contracts", rule, {
  valid: [
    { code: 'import { z as schema, type ZodType } from "zod/v4";' },
    { code: 'import { z } from "zod/v3"; import { z as legacy } from "zod";' },
    { code: 'export { z } from "zod/v4";' },
    { code: 'export * from "zod/v4";' },
    { code: 'import type { z as _z } from "zod/v4";' },
    { code: 'import type * as types from "zod/v4"; import z from "zod";' },
    { code: 'import type Zod from "zod/v4"; import z from "zod/v3";' },
    { code: 'import { type ZodType } from "zod/v3"; import { z } from "zod/v4";' },
    { code: 'import { type ZodType } from "zod/v4"; import z from "zod";' },
    { code: 'export type * from "zod/v3"; import { z } from "zod/v4";' },
    { code: 'export { type ZodType } from "zod/v4"; import z from "zod";' },
    {
      name: "TS2742 workaround in an oRPC router barrel",
      filename: "/repo/packages/contract-payment-service/src/contract/index.ts",
      options: sourceOptions,
      code: 'import type { z as _z } from "zod/v4"; export const contract = oc.router({});',
    },
    {
      name: "ordinary source does not need a Zod reference",
      filename: "/repo/src/lib/index.ts",
      options: sourceOptions,
      code: "export const api = app.router({});",
    },
    {
      name: "a non-router helper in the contract package",
      filename: "/repo/packages/contract-example/src/lib/index.ts",
      options: sourceOptions,
      code: "export const helper = foo.bar();",
    },
    {
      name: "adapter path relative to the lint working directory",
      cwd: "/repo",
      filename: "/repo/src/bridge.ts",
      options: adapterOptions,
      code: mixed,
    },
    {
      name: "named zod import used at source level",
      code: `
        import { z } from "zod";

        export const fooSchema = z.object({ id: z.string() });
      `,
    },
    {
      name: "default zod import",
      code: `
        import z from "zod";

        export const fooSchema = z.object({ id: z.string() });
      `,
    },
    {
      name: "namespace zod import",
      code: `
        import * as zod from "zod";

        export const fooSchema = zod.object({ id: zod.string() });
      `,
    },
    {
      name: "re-export from zod (load-bearing for declaration emit)",
      code: `
        import { initContract } from "@ts-rest/core";

        import { fooSchema } from "./foo.contract";
        import { barSchema } from "./bar.contract";

        export { z } from "zod";

        export const myContract = initContract().router({
          foo: { method: "GET", path: "/foo", responses: { 200: fooSchema } },
          bar: { method: "POST", path: "/bar", body: barSchema, responses: { 201: fooSchema } },
        });
      `,
    },
    {
      name: "export-all from zod",
      code: `
        export * from "zod";
      `,
    },
    {
      name: "side-effect import of zod still satisfies the rule",
      code: `
        import "zod";

        export const value = 1;
      `,
    },
  ],
  invalid: [
    {
      code: 'import type {} from "zod/v4";',
      errors: [{ messageId: "missingZodReference" }],
    },
    ...[
      "packages/contract-example/src/contract/index.ts",
      "packages/contract-example/src/contract/workerPayments.ts",
      "packages/contract-example/src/lib/worker.router.ts",
      "src/lib/worker.contract.ts",
      "packages\\contract-example\\src\\contract\\index.ts",
    ].map((filename) => ({
      filename,
      options: sourceOptions,
      code: "export const contract = { get: oc.route({}) };",
      errors: [{ messageId: "missingZodReference" }],
    })),
    ...["src/lib/accounts/index.ts", "src/lib/contracts/contract.ts"].map((file) => ({
      filename: `/repo/packages/contract-example/${file}`,
      options: sourceOptions,
      code: "export const contract = initContract().router({});",
      errors: [{ messageId: "missingZodReference" }],
    })),
    ...[
      'import z from "zod/v4";',
      'import * as z from "zod/v4";',
      'import z, { ZodError } from "zod/v4";',
      'import { default as z } from "zod/v4";',
      'import { "default" as z } from "zod/v4";',
      'import "zod/v4";',
      'import {} from "zod/v4";',
      'export { default as z } from "zod/v4";',
      'export * as z from "zod/v4";',
      'export {} from "zod/v4";',
    ].map((code) => ({
      filename: "/repo/src/worker.tsx",
      options: sourceOptions,
      code,
      errors: [{ messageId: "requireNamedZodV4" }],
    })),
    ...[
      mixed,
      'import { z } from "zod/v4"; import legacy from "zod";',
      'import { z } from "zod"; import { type ZodType, z as next } from "zod/v4";',
      'import { z } from "zod/v4"; export { z as legacy } from "zod/v3";',
      'export * from "zod"; export { z } from "zod/v4";',
      'import "zod"; import { z } from "zod/v4";',
      'import { z } from "zod/v4"; import z3 from "zod/v3"; import legacy from "zod";',
    ].map((code) => ({
      code,
      errors: [{ messageId: "mixedZodVersions" }],
    })),
    {
      name: "adapter exception does not allow default v4 imports",
      cwd: "/repo",
      filename: "/repo/src/bridge.ts",
      options: adapterOptions,
      code: 'import z from "zod/v4"; import legacy from "zod";',
      errors: [{ messageId: "requireNamedZodV4" }],
    },
    {
      name: "same basename in another directory is not an adapter",
      cwd: "/repo",
      filename: "/repo/other/src/bridge.ts",
      options: adapterOptions,
      code: mixed,
      errors: [{ messageId: "mixedZodVersions" }],
    },
    {
      name: "no zod reference — composes schemas from sibling files only (the shiftV3 case)",
      code: `
        import { initContract } from "@ts-rest/core";

        import { createDto, createResponse } from "./create.contract";
        import { listQuery, listResponse } from "./list.contract";

        export const myContract = initContract().router({
          create: { method: "POST", path: "/x", body: createDto, responses: { 201: createResponse } },
          list: { method: "GET", path: "/x", query: listQuery, responses: { 200: listResponse } },
        });
      `,
      errors: [{ messageId: "missingZodReference" }],
    },
    {
      name: "imports from unrelated packages but never zod",
      code: `
        import { initContract } from "@ts-rest/core";

        export const empty = initContract().router({});
      `,
      errors: [{ messageId: "missingZodReference" }],
    },
    {
      name: "imports from a similarly-named package, not zod",
      code: `
        import { something } from "zod-extras";

        export const value = something;
      `,
      errors: [{ messageId: "missingZodReference" }],
    },
  ],
});

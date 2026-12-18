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

const adapterOptions = [{ adapterFiles: ["src/bridge.ts"] }];
const mixed = 'import { z as legacy } from "zod/v3"; import { z } from "zod/v4";';

ruleTester.run("enforce-zod-imports", rule, {
  valid: [
    { code: 'import { z as schema, type ZodType } from "zod/v4";' },
    { code: 'import { z } from "zod/v3"; import { z as legacy } from "zod";' },
    { code: 'export { z } from "zod/v4";' },
    { code: 'export * from "zod/v4";' },
    { code: 'import type { z as _z } from "zod/v4";' },
    { code: 'import { z } from "zod/v4"; import * as mini from "zod/v4-mini";' },
    { code: 'import type * as types from "zod/v4"; import z from "zod";' },
    { code: 'import type Zod from "zod/v4"; import z from "zod/v3";' },
    { code: 'import { type ZodType } from "zod/v3"; import { z } from "zod/v4";' },
    { code: 'import { type ZodType } from "zod/v4"; import z from "zod";' },
    { code: 'export type * from "zod/v3"; import { z } from "zod/v4";' },
    { code: 'export { type ZodType } from "zod/v4"; import z from "zod";' },
    {
      name: "routers and contracts need no Zod reference",
      filename: "/repo/src/example.contract.ts",
      code: "export const api = app.router({});",
    },
    { code: 'import z from "zod"; import * as legacy from "zod/v3";' },
    {
      code: 'import { z } from "zod/v4"; import * as core from "zod/v4/core"; import { string } from "zod/v4/mini";',
    },
    { code: 'import { z } from "zod/v3"; import type { $ZodType } from "zod/v4/core";' },
    { code: 'import { z } from "zod/v3"; import { type ZodMiniType } from "zod/v4/mini";' },
    { code: 'export { z as default } from "zod/v4";' },
    { code: 'import { z } from "zod/v4"; export { z };' },
    {
      name: "adapter path relative to the lint working directory",
      cwd: "/repo",
      filename: "/repo/src/bridge.ts",
      options: adapterOptions,
      code: mixed,
    },
  ],
  invalid: [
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
      code,
      errors: [{ messageId: "requireNamedZodV4" }],
    })),
    ...[
      mixed,
      'import { z } from "zod"; import * as mini from "zod/v4-mini";',
      'import { z } from "zod"; import { $ZodError } from "zod/v4/core";',
      'import * as mini from "zod/v4/mini"; import { z } from "zod/v3";',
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
  ],
});

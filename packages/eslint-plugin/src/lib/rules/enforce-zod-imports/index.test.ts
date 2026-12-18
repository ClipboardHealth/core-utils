import { TSESLint } from "@typescript-eslint/utils";

import { rules } from "../../../index";

const rule = rules["enforce-zod-imports"];

// eslint-disable-next-line n/no-unpublished-require
const parser = require.resolve("@typescript-eslint/parser");

const ruleTester = new TSESLint.RuleTester({
  parser,
  parserOptions: {
    ecmaVersion: 2020,
    sourceType: "module",
  },
});

ruleTester.run("enforce-zod-imports", rule as never, {
  valid: [
    { code: 'import { z } from "zod/v4";' },
    { code: 'import type { z as _z } from "zod/v4"; import legacy from "zod";' },
    { code: 'import { type ZodType } from "zod/v3"; import { z } from "zod/v4";' },
    {
      filename: "src/bridge.ts",
      options: [{ adapterFiles: ["src/bridge.ts"] }],
      code: 'import legacy from "zod"; import { z } from "zod/v4";',
    },
  ],
  invalid: [
    {
      code: 'import * as z from "zod/v4";',
      errors: [{ messageId: "requireNamedZodV4" }],
    },
    {
      code: 'import z from "zod/v4";',
      errors: [{ messageId: "requireNamedZodV4" }],
    },
    {
      code: 'import legacy from "zod"; import { z } from "zod/v4/mini";',
      errors: [{ messageId: "mixedZodVersions" }],
    },
  ],
});

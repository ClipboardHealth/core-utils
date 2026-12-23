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

const error = { messageId: "useSharedPaginationLinks" } as const;

ruleTester.run("require-shared-pagination-links", rule, {
  valid: [
    {
      name: "shared schema",
      code: `
        import { cursorPaginationLinks } from "@clipboard-health/json-api-nestjs/v4";

        export const response = z.object({ data: z.array(user), links: cursorPaginationLinks });
      `,
    },
    {
      name: "shared schema with .extend(...) and .optional()",
      code: `
        import { cursorPaginationLinks } from "@clipboard-health/json-api-nestjs/v4";

        export const response = z.object({
          links: cursorPaginationLinks.extend({ next: z.string().nullable(), self: z.string() }).optional(),
        });
      `,
    },
    {
      name: "same-file constant built on the shared schema",
      code: `
        import { cursorPaginationLinks } from "@clipboard-health/json-api-nestjs";

        const links = cursorPaginationLinks.extend({ self: z.string() });

        export const response = z.object({ links });
      `,
    },
    {
      name: "links object without pagination keys",
      code: `export const response = z.object({ links: z.object({ self: z.string() }) });`,
    },
    {
      name: "pagination keys outside a links property",
      code: `export const response = z.object({ meta: z.object({ next: z.string() }) });`,
    },
    {
      name: "plain links value that isn't a schema",
      code: `export const document = { links: { next: "/users?page[cursor]=b" } };`,
    },
    {
      name: "computed links key",
      code: `export const response = z.object({ [links]: z.object({ next: z.string() }) });`,
    },
    {
      name: "constant from another file",
      code: `
        import { links } from "./links";

        export const response = z.object({ links });
      `,
    },
    {
      name: "let binding is not followed",
      code: `
        let links = z.object({ next: z.string() });

        export const response = z.object({ links });
      `,
    },
    {
      name: "self-referencing constants don't loop",
      code: `
        const a = b.optional();
        const b = a.optional();

        export const response = z.object({ links: a });
      `,
    },
    {
      name: "object factory on a receiver that isn't Zod",
      code: `
        const builder = { object: (value: unknown) => value };

        export const document = { links: builder.object({ next: "/users?page[cursor]=b" }) };
      `,
    },
    {
      name: "parse result of a hand-written object",
      code: `
        import { z } from "zod";

        export const response = z.object({ links: z.object({ next: z.string() }).parse(data) });
      `,
    },
    {
      name: "safeParse result of a same-file constant",
      code: `
        import { z } from "zod";

        const parsed = z.object({ next: z.string() }).safeParse(data);

        export const response = z.object({ links: parsed });
      `,
    },
  ],
  invalid: [
    {
      name: "direct object",
      code: `
        import { z } from "zod";

        export const response = z.object({
          links: z.object({ next: z.string().optional(), prev: z.string().optional() }),
        });
      `,
      errors: [error],
    },
    {
      name: "chained .optional()",
      code: `
        import { z } from "zod";

        export const response = z.object({ links: z.object({ nextCursor: z.string() }).optional() });
      `,
      errors: [error],
    },
    {
      name: "chained .strict().nullish()",
      code: `
        import { z } from "zod";

        export const response = z.object({ links: z.object({ prevCursor: z.string() }).strict().nullish() });
      `,
      errors: [error],
    },
    {
      name: "strictObject and string-literal keys",
      code: `
        import { z } from "zod";

        export const response = z.object({ "links": z.strictObject({ "next": z.string() }) });
      `,
      errors: [error],
    },
    {
      name: "Zod v4 namespace import",
      code: `
        import * as zod from "zod/v4";

        export const response = zod.object({ links: zod.object({ next: zod.string() }) });
      `,
      errors: [error],
    },
    {
      name: "same-file alias of a Zod import",
      code: `
        import { z } from "zod";

        const zod = z;

        export const response = z.object({ links: zod.object({ next: zod.string() }) });
      `,
      errors: [error],
    },
    {
      name: "same-file constant",
      code: `
        import { z } from "zod";

        const paginationLinks = z.object({ next: z.string().optional(), self: z.string() });

        export const response = z.object({ links: paginationLinks });
      `,
      errors: [error],
    },
    {
      name: "same-file constant with a chain on both sides",
      code: `
        import { z } from "zod";

        const paginationLinks = z.object({ next: z.string() }).strict();
        const optionalLinks = paginationLinks.optional();

        export const response = z.object({ links: optionalLinks.nullable() });
      `,
      errors: [error],
    },
    {
      name: "shorthand property for a same-file constant",
      code: `
        import { z } from "zod";

        const links = z.object({ next: z.string() });

        export const response = z.object({ links });
      `,
      errors: [error],
    },
    {
      name: "hand-written object extended with more fields",
      code: `
        import { z } from "zod";

        export const response = z.object({ links: z.object({ next: z.string() }).extend({ self: z.string() }) });
      `,
      errors: [error],
    },
  ],
});

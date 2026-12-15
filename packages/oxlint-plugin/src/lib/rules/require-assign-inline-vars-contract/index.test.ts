import { RuleTester } from "oxlint/plugins-dev";

import rule from "./index";

RuleTester.describe = (name, run) => {
  describe(name, () => {
    run();
  });
};
RuleTester.it = it;

const ruleTester = new RuleTester({
  eslintCompat: true,
  languageOptions: {
    parserOptions: { lang: "tsx" },
    sourceType: "module",
  },
});

const missingContract = { messageId: "missingContract" } as const;

ruleTester.run("require-assign-inline-vars-contract", rule, {
  valid: [
    {
      name: "contract and values",
      code: `
        import { assignInlineVars } from "@vanilla-extract/dynamic";
        const style = assignInlineVars(boxVars, { hoverBackground: color });
      `,
    },
    {
      name: "contract and values in a JSX style prop",
      code: `
        import { assignInlineVars } from "@vanilla-extract/dynamic";
        const element = <div style={assignInlineVars(boxVars, { hoverBackground: color })} />;
      `,
    },
    {
      name: "namespace import with contract and values",
      code: `
        import * as dynamic from "@vanilla-extract/dynamic";
        const style = dynamic.assignInlineVars(boxVars, { hoverBackground: color });
      `,
    },
    {
      name: "spread arguments",
      code: `
        import { assignInlineVars } from "@vanilla-extract/dynamic";
        const style = assignInlineVars(...args);
      `,
    },
    {
      name: "assignInlineVars from another module",
      code: `
        import { assignInlineVars } from "./assignInlineVars";
        const style = assignInlineVars({ [color]: value });
      `,
    },
    {
      name: "local function named assignInlineVars",
      code: `
        function assignInlineVars(vars: Record<string, string>) { return vars; }
        const style = assignInlineVars({ [color]: value });
      `,
    },
    {
      name: "import shadowed by a parameter",
      code: `
        import { assignInlineVars } from "@vanilla-extract/dynamic";
        function apply(assignInlineVars: (vars: object) => object) {
          return assignInlineVars({ [color]: value });
        }
      `,
    },
    {
      name: "another export of the dynamic module",
      code: `
        import { setElementVars } from "@vanilla-extract/dynamic";
        setElementVars(element, { [color]: value });
      `,
    },
    {
      name: "another member of the namespace",
      code: `
        import * as dynamic from "@vanilla-extract/dynamic";
        dynamic.setElementVars(element, { [color]: value });
      `,
    },
    {
      name: "computed member that is not a string",
      code: `
        import * as dynamic from "@vanilla-extract/dynamic";
        const style = dynamic[name]({ [color]: value });
      `,
    },
  ],
  invalid: [
    {
      name: "vars object only",
      code: `
        import { assignInlineVars } from "@vanilla-extract/dynamic";
        const style = assignInlineVars({ [boxVars.hoverBackground]: color });
      `,
      errors: [{ ...missingContract, line: 3, column: 23 }],
    },
    {
      name: "vars object in a JSX style prop",
      code: `
        import { assignInlineVars } from "@vanilla-extract/dynamic";
        const element = <div style={assignInlineVars({ [hoverBackground]: color })} />;
      `,
      errors: [missingContract],
    },
    {
      name: "vars object held in a variable",
      code: `
        import { assignInlineVars } from "@vanilla-extract/dynamic";
        const style = assignInlineVars(vars);
      `,
      errors: [missingContract],
    },
    {
      name: "no arguments",
      code: `
        import { assignInlineVars } from "@vanilla-extract/dynamic";
        const style = assignInlineVars();
      `,
      errors: [missingContract],
    },
    {
      name: "renamed import",
      code: `
        import { assignInlineVars as inlineVars } from "@vanilla-extract/dynamic";
        const style = inlineVars({ [hoverBackground]: color });
      `,
      errors: [missingContract],
    },
    {
      name: "namespace import",
      code: `
        import * as dynamic from "@vanilla-extract/dynamic";
        const style = dynamic.assignInlineVars({ [hoverBackground]: color });
      `,
      errors: [missingContract],
    },
    {
      name: "namespace import with a computed string member",
      code: `
        import * as dynamic from "@vanilla-extract/dynamic";
        const style = dynamic["assignInlineVars"]({ [hoverBackground]: color });
      `,
      errors: [missingContract],
    },
    {
      name: "call inside a nested function",
      code: `
        import { assignInlineVars } from "@vanilla-extract/dynamic";
        export function Box({ color }: { color: string }) {
          return <div style={assignInlineVars({ [hoverBackground]: color })} />;
        }
      `,
      errors: [missingContract],
    },
  ],
});

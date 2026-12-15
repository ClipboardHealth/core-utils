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

function rawTypography(property: string, value: string) {
  return { messageId: "rawTypography", data: { property, value } } as const;
}

ruleTester.run("no-raw-typography", rule, {
  valid: [
    { name: "zero font size", code: "<Box sx={{ fontSize: 0 }} />;" },
    { name: "zero letter spacing", code: "<Box sx={{ letterSpacing: 0 }} />;" },
    { name: "normal keyword", code: '<Box sx={{ fontWeight: "normal" }} />;' },
    { name: "inherit keyword", code: '<Box sx={{ fontSize: "inherit" }} />;' },
    { name: "initial keyword", code: '<Box sx={{ fontFamily: "initial" }} />;' },
    { name: "unset keyword", code: '<Box sx={{ lineHeight: "unset" }} />;' },
    {
      name: "design-system token",
      code: "<Box sx={{ fontSize: tokens.typography.bodyMd.fontSize }} />;",
    },
    {
      name: "MUI theme reference",
      code: "<Box sx={(theme) => ({ fontWeight: theme.typography.fontWeightMedium })} />;",
    },
    { name: "constant", code: "<Box sx={{ fontFamily: FONT_FAMILY }} />;" },
    {
      name: "CSS variable",
      code: '<Box sx={{ fontSize: "var(--cb-typography-body-md-font-size)" }} />;',
    },
    { name: "MUI typography variant key", code: '<Box sx={{ typography: "body2" }} />;' },
    { name: "tagged template CSS", code: "const Title = styled.div`font-size: 14px;`;" },
    { name: "object outside a style context", code: "const config = { fontSize: 12 };" },
    { name: "computed key", code: "<Box sx={{ [key]: 12 }} />;" },
    {
      name: "template literal with substitution",
      code: `<Box sx={{ fontSize: \`\${size}px\` }} />;`,
    },
    { name: "object passed as a JSX child", code: "<Box>{format({ fontSize: 12 })}</Box>;" },
    {
      name: "unrelated call",
      code: "const theme = createTheme({ typography: { fontSize: 14 } });",
    },
    {
      name: "non-style variable inside a JSX attribute callback",
      code: "<Box sx={() => { const base = { fontSize: 14 }; return base; }} />;",
    },
    {
      name: "responsive array of allowed values",
      code: "<Box sx={{ fontSize: [0, null, tokens.typography.bodyMd.fontSize] }} />;",
    },
    { name: "destructuring default", code: "const { fontSize = 12 } = props;" },
    { name: "non-typography property", code: '<Box sx={{ color: "red", padding: 12 }} />;' },
  ],
  invalid: [
    {
      name: "numeric font size",
      code: "<Box sx={{ fontSize: 14 }} />;",
      errors: [{ ...rawTypography("fontSize", "14"), line: 1, column: 22 }],
    },
    {
      name: "px font size",
      code: '<Box sx={{ fontSize: "14px" }} />;',
      errors: [rawTypography("fontSize", '"14px"')],
    },
    {
      name: "inline style line height",
      code: '<div style={{ lineHeight: "20px" }} />;',
      errors: [rawTypography("lineHeight", '"20px"')],
    },
    {
      name: "numeric font weight",
      code: "<Box sx={{ fontWeight: 600 }} />;",
      errors: [rawTypography("fontWeight", "600")],
    },
    {
      name: "keyword font weight",
      code: '<Box sx={{ fontWeight: "bold" }} />;',
      errors: [rawTypography("fontWeight", '"bold"')],
    },
    {
      name: "regular font weight",
      code: "<Box sx={{ fontWeight: 400 }} />;",
      errors: [rawTypography("fontWeight", "400")],
    },
    {
      name: "letter spacing",
      code: '<Box sx={{ letterSpacing: "0.5px" }} />;',
      errors: [rawTypography("letterSpacing", '"0.5px"')],
    },
    {
      name: "negative letter spacing",
      code: "<Box sx={{ letterSpacing: -0.5 }} />;",
      errors: [rawTypography("letterSpacing", "-0.5")],
    },
    {
      name: "monospace font family",
      code: '<Box sx={{ fontFamily: "monospace" }} />;',
      errors: [rawTypography("fontFamily", '"monospace"')],
    },
    {
      name: "font shorthand",
      code: '<Box sx={{ font: "600 14px Lato" }} />;',
      errors: [rawTypography("font", '"600 14px Lato"')],
    },
    {
      name: "unitless line height",
      code: "<Box sx={{ lineHeight: 1 }} />;",
      errors: [rawTypography("lineHeight", "1")],
    },
    {
      name: "template literal without substitutions",
      code: "<Box sx={{ fontSize: `14px` }} />;",
      errors: [rawTypography("fontSize", "`14px`")],
    },
    {
      name: "as const",
      code: "<Box sx={{ fontWeight: 600 as const }} />;",
      errors: [rawTypography("fontWeight", "600")],
    },
    {
      name: "sx callback",
      code: "<Box sx={(theme) => ({ fontSize: 12 })} />;",
      errors: [rawTypography("fontSize", "12")],
    },
    {
      name: "sx array",
      code: "<Box sx={[{ fontSize: 12 }, other]} />;",
      errors: [rawTypography("fontSize", "12")],
    },
    {
      name: "nested selector",
      code: '<Box sx={{ "&:hover": { fontWeight: 700 } }} />;',
      errors: [rawTypography("fontWeight", "700")],
    },
    {
      name: "breakpoint values",
      code: "<Box sx={{ fontSize: { xs: 12, md: 14 } }} />;",
      errors: [rawTypography("fontSize", "12"), rawTypography("fontSize", "14")],
    },
    {
      name: "responsive array values",
      code: "<Box sx={{ fontSize: [12, null, 14] }} />;",
      errors: [rawTypography("fontSize", "12"), rawTypography("fontSize", "14")],
    },
    {
      name: "both ternary branches",
      code: "<Box sx={{ fontSize: isBig ? 16 : 14 }} />;",
      errors: [rawTypography("fontSize", "16"), rawTypography("fontSize", "14")],
    },
    {
      name: "one literal ternary branch",
      code: "<Box sx={{ fontSize: isBig ? tokens.typography.bodyLg.fontSize : 14 }} />;",
      errors: [rawTypography("fontSize", "14")],
    },
    {
      name: "styled object argument",
      code: 'const Label = styled("div")({ fontSize: 12 });',
      errors: [rawTypography("fontSize", "12")],
    },
    {
      name: "styled member object argument",
      code: "const Label = styled.div({ fontSize: 12 });",
      errors: [rawTypography("fontSize", "12")],
    },
    {
      name: "styled callback",
      code: "const Label = styled(Typography)(({ theme }) => ({ fontWeight: 600 }));",
      errors: [rawTypography("fontWeight", "600")],
    },
    {
      name: "css object argument",
      code: "const label = css({ fontSize: 12 });",
      errors: [rawTypography("fontSize", "12")],
    },
    {
      name: "vanilla-extract style",
      code: 'export const label = style({ fontSize: "12px" });',
      errors: [rawTypography("fontSize", '"12px"')],
    },
    {
      name: "vanilla-extract styleVariants",
      code: "export const sizes = styleVariants({ small: { fontSize: 12 } });",
      errors: [rawTypography("fontSize", "12")],
    },
    {
      name: "variable typed SxProps",
      code: "const label: SxProps<Theme> = { fontSize: 12 };",
      errors: [rawTypography("fontSize", "12")],
    },
    {
      name: "variable typed React.CSSProperties",
      code: "const label: React.CSSProperties = { fontSize: 12 };",
      errors: [rawTypography("fontSize", "12")],
    },
    {
      name: "object satisfying CSSProperties",
      code: "const label = { fontSize: 12 } satisfies CSSProperties;",
      errors: [rawTypography("fontSize", "12")],
    },
    {
      name: "object asserted as CSSProperties with angle brackets",
      code: "const label = <CSSProperties>{ fontSize: 12 };",
      languageOptions: { parserOptions: { lang: "ts" } },
      errors: [rawTypography("fontSize", "12")],
    },
    {
      name: "value asserted with angle brackets",
      code: "const titleStyle = { fontSize: <number>12 };",
      languageOptions: { parserOptions: { lang: "ts" } },
      errors: [rawTypography("fontSize", "12")],
    },
    {
      name: "variable named with style",
      code: "const titleStyle = { fontWeight: 600 };",
      errors: [rawTypography("fontWeight", "600")],
    },
    {
      name: "variable named with sx",
      code: "const labelSx = { fontSize: 12 };",
      errors: [rawTypography("fontSize", "12")],
    },
    {
      name: "variable named with css in another case",
      code: "const CSS_LABEL = { fontSize: 12 };",
      errors: [rawTypography("fontSize", "12")],
    },
    {
      name: "string key",
      code: '<Box sx={{ "fontSize": 12 }} />;',
      errors: [rawTypography("fontSize", "12")],
    },
    {
      name: "one report per line",
      code: "<Box\n  sx={{\n    fontSize: 14,\n    fontWeight: 600,\n  }}\n/>;",
      errors: [
        { ...rawTypography("fontSize", "14"), line: 3, column: 15 },
        { ...rawTypography("fontWeight", "600"), line: 4, column: 17 },
      ],
    },
  ],
});

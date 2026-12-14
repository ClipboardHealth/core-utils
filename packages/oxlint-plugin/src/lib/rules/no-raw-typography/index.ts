import { defineRule } from "@oxlint/plugins";

import { findRawStyleValues, type RawStyleLiteral } from "../../internal/rawStyleValues";

const TYPOGRAPHY_PROPERTIES = new Set([
  "fontSize",
  "fontWeight",
  "fontFamily",
  "lineHeight",
  "letterSpacing",
  "font",
]);
const CSS_WIDE_KEYWORDS = new Set(["inherit", "initial", "unset", "normal"]);

function isAllowedTypographyValue(value: RawStyleLiteral): boolean {
  if (typeof value === "number") {
    return value === 0;
  }

  const normalized = value.trim().toLowerCase();
  return normalized === "0" || CSS_WIDE_KEYWORDS.has(normalized) || normalized.includes("var(--");
}

const rule = defineRule({
  meta: {
    type: "suggestion",
    docs: {
      description: "Disallow raw typography values in style objects; use design-system text styles",
      url: "https://github.com/ClipboardHealth/core-utils/tree/main/packages/oxlint-plugin/src/lib/rules/no-raw-typography",
    },
    schema: [],
    messages: {
      rawTypography:
        "Raw {{property}} value {{value}}. Use a design-system text style: <Text variant> or tokens.typography.<style>.{{property}}.",
    },
  },
  create(context) {
    return {
      Property(node) {
        const rawValues = findRawStyleValues(node, {
          properties: TYPOGRAPHY_PROPERTIES,
          isAllowedValue: isAllowedTypographyValue,
        });
        for (const { property, node: valueNode } of rawValues) {
          context.report({
            node: valueNode,
            messageId: "rawTypography",
            data: { property, value: context.sourceCode.getText(valueNode) },
          });
        }
      },
    };
  },
});

export default rule;

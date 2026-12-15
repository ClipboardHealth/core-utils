import { defineRule, type ESTree } from "@oxlint/plugins";

import { findVariable } from "../../internal/findVariable";

const DYNAMIC_MODULE = "@vanilla-extract/dynamic";
const ASSIGN_INLINE_VARS = "assignInlineVars";

const rule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Require assignInlineVars to take a contract, so leaving out a variable is a type error",
      url: "https://github.com/ClipboardHealth/core-utils/tree/main/packages/oxlint-plugin/src/lib/rules/require-assign-inline-vars-contract",
    },
    schema: [],
    messages: {
      missingContract:
        "Call assignInlineVars(contract, values). Declare the variables with createThemeContract in the *.css.ts file, so leaving one out of values is a type error.",
    },
  },
  create(context) {
    function isImportFromDynamic(
      identifier: ESTree.IdentifierReference,
      matchesSpecifier: (specifier: ESTree.Node) => boolean,
    ): boolean {
      const definition = findVariable(context.sourceCode, identifier)?.defs[0];
      return (
        definition?.type === "ImportBinding" &&
        definition.parent?.type === "ImportDeclaration" &&
        definition.parent.source.value === DYNAMIC_MODULE &&
        matchesSpecifier(definition.node)
      );
    }

    function isAssignInlineVars(callee: ESTree.Expression): boolean {
      if (callee.type === "Identifier") {
        return isImportFromDynamic(
          callee,
          (specifier) =>
            specifier.type === "ImportSpecifier" &&
            moduleExportName(specifier.imported) === ASSIGN_INLINE_VARS,
        );
      }

      return (
        callee.type === "MemberExpression" &&
        callee.object.type === "Identifier" &&
        memberName(callee) === ASSIGN_INLINE_VARS &&
        isImportFromDynamic(
          callee.object,
          (specifier) => specifier.type === "ImportNamespaceSpecifier",
        )
      );
    }

    return {
      CallExpression(node) {
        const passesContract =
          node.arguments.length >= 2 ||
          node.arguments.some((argument) => argument.type === "SpreadElement");
        if (!passesContract && isAssignInlineVars(node.callee)) {
          context.report({ node, messageId: "missingContract" });
        }
      },
    };
  },
});

function moduleExportName(name: ESTree.ModuleExportName): string {
  return name.type === "Literal" ? name.value : name.name;
}

function memberName(member: ESTree.MemberExpression): string | undefined {
  if (!member.computed && member.property.type === "Identifier") {
    return member.property.name;
  }

  return member.property.type === "Literal" && typeof member.property.value === "string"
    ? member.property.value
    : undefined;
}

export default rule;

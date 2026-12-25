/**
 * @fileoverview Require response schemas to use `cursorPaginationLinks` for cursor pagination links.
 *
 * Reports a `links` property set to a hand-written Zod object with a pagination key, directly or
 * through a `const` in the same file. Schemas imported from other files and function wrappers, such
 * as Zod Mini's `z.optional(...)`, are out of scope.
 */
import { defineRule, type ESTree, type Variable } from "@oxlint/plugins";

import { findVariable } from "../../internal/findVariable";
import { unwrap } from "../../internal/unwrap";

const PAGINATION_KEYS = new Set(["next", "nextCursor", "prev", "prevCursor"]);
const OBJECT_FACTORIES = new Set(["looseObject", "object", "strictObject"]);
/** Methods that return a schema of the same object. Any other call ends the chain. */
const SCHEMA_METHODS = new Set([
  "catch",
  "default",
  "describe",
  "extend",
  "loose",
  "merge",
  "nullable",
  "nullish",
  "omit",
  "optional",
  "partial",
  "passthrough",
  "pick",
  "readonly",
  "refine",
  "required",
  "strict",
  "strip",
  "superRefine",
]);

/** The name of a non-computed key, which is an identifier or a string literal. */
function keyName(node: ESTree.Node): string | undefined {
  if (node.type === "Identifier") {
    return node.name;
  }

  return node.type === "Literal" && typeof node.value === "string" ? node.value : undefined;
}

/** `zod`, or one of its subpaths such as `zod/v4` or `zod/mini`. */
function isZodModule(source: string): boolean {
  return source === "zod" || source.startsWith("zod/");
}

function hasPaginationKey(shape: ESTree.Node | undefined): boolean {
  return (
    shape?.type === "ObjectExpression" &&
    shape.properties.some(
      (property) =>
        property.type === "Property" &&
        !property.computed &&
        PAGINATION_KEYS.has(keyName(property.key) ?? ""),
    )
  );
}

/** The initializer of `const name = ...`, the only binding the rule follows. */
function constInitializer(variable: Variable | undefined): ESTree.Node | undefined {
  const definition = variable?.defs[0];
  if (
    definition?.type !== "Variable" ||
    definition.parent?.type !== "VariableDeclaration" ||
    definition.parent.kind !== "const" ||
    definition.node.type !== "VariableDeclarator" ||
    definition.node.id.type !== "Identifier"
  ) {
    return undefined;
  }

  return definition.node.init ?? undefined;
}

const rule = defineRule({
  meta: {
    type: "suggestion",
    docs: {
      description:
        "Require cursor-paginated response schemas to use the shared cursorPaginationLinks schema for links",
      url: "https://github.com/ClipboardHealth/core-utils/tree/main/packages/oxlint-plugin/src/lib/rules/require-shared-pagination-links",
    },
    schema: [],
    messages: {
      useSharedPaginationLinks:
        "Use `cursorPaginationLinks` from @clipboard-health/json-api-nestjs (or its /v4 entry point) instead of a hand-written links schema, so every contract parses the same next, prev, nextCursor and prevCursor. Call `.extend(...)` on it to add or change a field and `.optional()` when links may be absent.",
    },
  },
  create(context) {
    function isZodImport(node: ESTree.Node): boolean {
      if (node.type !== "Identifier") {
        return false;
      }

      const definition = findVariable(context.sourceCode, node)?.defs[0];
      return (
        definition?.type === "ImportBinding" &&
        definition.parent?.type === "ImportDeclaration" &&
        isZodModule(definition.parent.source.value)
      );
    }

    function isHandWrittenLinks(node: ESTree.Node, followed: Set<Variable>): boolean {
      const current = unwrap(node);

      if (current?.type === "Identifier") {
        const variable = findVariable(context.sourceCode, current);
        const initializer = constInitializer(variable);
        if (variable === undefined || initializer === undefined || followed.has(variable)) {
          return false;
        }

        followed.add(variable);
        return isHandWrittenLinks(initializer, followed);
      }

      if (current?.type !== "CallExpression" || current.callee.type !== "MemberExpression") {
        return false;
      }

      const { callee } = current;
      const methodName = keyName(callee.property) ?? "";
      if (!callee.computed && OBJECT_FACTORIES.has(methodName)) {
        return isZodImport(callee.object) && hasPaginationKey(current.arguments[0]);
      }

      return SCHEMA_METHODS.has(methodName) && isHandWrittenLinks(callee.object, followed);
    }

    return {
      Property(node) {
        if (
          node.parent.type !== "ObjectExpression" ||
          node.computed ||
          keyName(node.key) !== "links" ||
          !isHandWrittenLinks(node.value, new Set())
        ) {
          return;
        }

        context.report({ node: node.value, messageId: "useSharedPaginationLinks" });
      },
    };
  },
});

export default rule;

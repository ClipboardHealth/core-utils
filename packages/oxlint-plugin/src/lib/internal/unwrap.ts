import type { ESTree } from "@oxlint/plugins";

export function unwrap(node: ESTree.Node | undefined): ESTree.Node | undefined {
  let current = node;

  while (
    current?.type === "ChainExpression" ||
    current?.type === "ParenthesizedExpression" ||
    current?.type === "TSAsExpression" ||
    current?.type === "TSInstantiationExpression" ||
    current?.type === "TSNonNullExpression" ||
    current?.type === "TSSatisfiesExpression" ||
    current?.type === "TSTypeAssertion"
  ) {
    current = current.expression;
  }

  return current;
}

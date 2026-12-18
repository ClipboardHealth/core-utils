import path from "node:path";

import { defineRule, type ESTree } from "@oxlint/plugins";

const ENGINES = new Map([
  ["zod", "v3"],
  ["zod/v3", "v3"],
  ["zod/v4", "v4"],
  ["zod/v4/core", "v4"],
  ["zod/v4/mini", "v4"],
  ["zod/v4-mini", "v4"],
]);

type ZodDeclaration =
  | ESTree.ImportDeclaration
  | ESTree.ExportNamedDeclaration
  | ESTree.ExportAllDeclaration;

function isTypeOnly(node: ZodDeclaration): boolean {
  if (node.type === "ImportDeclaration") {
    return (
      node.importKind === "type" ||
      (node.specifiers.length > 0 &&
        node.specifiers.every(
          (specifier) => specifier.type === "ImportSpecifier" && specifier.importKind === "type",
        ))
    );
  }
  return (
    node.exportKind === "type" ||
    (node.type === "ExportNamedDeclaration" &&
      node.specifiers.length > 0 &&
      node.specifiers.every((specifier) => specifier.exportKind === "type"))
  );
}

function isDefault(name: ESTree.ModuleExportName): boolean {
  return (name.type === "Identifier" ? name.name : name.value) === "default";
}

function hasUnsafeV4Binding(node: ZodDeclaration): boolean {
  if (node.type === "ImportDeclaration") {
    return (
      node.specifiers.length === 0 ||
      node.specifiers.some(
        (specifier) =>
          specifier.type !== "ImportSpecifier" ||
          (specifier.importKind !== "type" && isDefault(specifier.imported)),
      )
    );
  }
  if (node.type === "ExportAllDeclaration") {
    return node.exported !== null;
  }
  return (
    node.specifiers.length === 0 ||
    node.specifiers.some(
      (specifier) => specifier.exportKind !== "type" && isDefault(specifier.local),
    )
  );
}

const rule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Require named zod/v4 imports and a single runtime Zod engine per file",
      url: "https://github.com/ClipboardHealth/core-utils/tree/main/packages/oxlint-plugin#zod-imports-in-shipped-code",
    },
    schema: [
      {
        type: "object",
        properties: {
          adapterFiles: { type: "array", items: { type: "string" }, uniqueItems: true },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      requireNamedZodV4:
        'Use a named binding such as `import { z } from "zod/v4"` or remove the import if no binding is needed.',
      mixedZodVersions:
        "Use values from only one Zod engine per file. Import types with `import type` or list the adapter in adapterFiles.",
    },
  },
  create: (context) => {
    const [options] = context.options;
    const { adapterFiles } =
      typeof options === "object" && options !== null && !Array.isArray(options) ? options : {};
    let firstEngine: string | undefined;
    let checkedMix = false;

    function checkDeclaration(node: ZodDeclaration): void {
      const source = node.source?.value;
      const engine = source && ENGINES.get(source);
      if (!engine || isTypeOnly(node)) {
        return;
      }

      if (source === "zod/v4" && hasUnsafeV4Binding(node)) {
        context.report({ node, messageId: "requireNamedZodV4" });
      }

      firstEngine ??= engine;
      if (engine !== firstEngine && !checkedMix) {
        checkedMix = true;
        const relativePath = path
          .relative(context.cwd || context.getCwd(), context.filename || context.getFilename())
          .split(path.sep)
          .join("/");
        if (!Array.isArray(adapterFiles) || !adapterFiles.includes(relativePath)) {
          context.report({ node, messageId: "mixedZodVersions" });
        }
      }
    }

    return {
      ImportDeclaration: checkDeclaration,
      ExportNamedDeclaration: checkDeclaration,
      ExportAllDeclaration: checkDeclaration,
    };
  },
});

export default rule;

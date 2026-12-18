import path from "node:path";

import { defineRule, type ESTree } from "@oxlint/plugins";

const ZOD_MODULES = new Set(["zod", "zod/v3", "zod/v4"]);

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
      description:
        "Require a Zod reference in contracts and routers, named Zod v4 imports and one runtime engine per file",
      url: "https://github.com/ClipboardHealth/core-utils/tree/main/packages/eslint-plugin/src/lib/rules/require-zod-import-in-contracts",
    },
    schema: [
      {
        type: "object",
        properties: {
          scope: { enum: ["contracts", "source"] },
          adapterFiles: { type: "array", items: { type: "string" }, uniqueItems: true },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      missingZodReference:
        'Reference Zod in this contract so TypeScript can emit portable declarations. For v4 routers that only compose schemas, add `import type { z as _z } from "zod/v4"`. For v3, use `export { z } from "zod"`.',
      requireNamedZodV4:
        'Use named bindings such as `import { z } from "zod/v4"`. Default and namespace imports pull every locale into the bundle. A side-effect import cannot fix TS2742.',
      mixedZodVersions:
        "Use values from only one Zod engine per file. Import types with `import type` or list the adapter in adapterFiles.",
    },
  },
  create(context) {
    const [rawOptions] = context.options;
    const { scope, adapterFiles } =
      typeof rawOptions === "object" && rawOptions !== null && !Array.isArray(rawOptions)
        ? rawOptions
        : {};
    const filename = context.filename || context.getFilename();
    const normalized = filename.replaceAll("\\", "/");
    const contractPackage = /(?:^|\/)packages\/contract-[^/]+\/src\//.test(normalized);
    // Existing overrides select contracts themselves. Source-wide overrides also see ordinary files.
    let needsReference =
      scope !== "source" ||
      normalized.endsWith(".contract.ts") ||
      /(?:^|\/)src\/contract\/.*\.ts$/.test(normalized) ||
      (contractPackage && normalized.endsWith(".router.ts"));
    let hasReference = false;
    let firstEngine: "v3" | "v4" | undefined;
    let reportedMix = false;

    function checkDeclaration(node: ZodDeclaration): void {
      const source = node.source?.value;
      if (source === undefined || !ZOD_MODULES.has(source)) {
        return;
      }
      const engine = source === "zod/v4" ? "v4" : "v3";
      const typeOnly = isTypeOnly(node);
      if (
        engine === "v4" &&
        typeOnly &&
        node.type !== "ExportAllDeclaration" &&
        node.specifiers.length === 0
      ) {
        return;
      }
      hasReference = true;
      if (typeOnly) {
        return;
      }
      if (engine === "v4" && hasUnsafeV4Binding(node)) {
        context.report({ node, messageId: "requireNamedZodV4" });
      }
      firstEngine ??= engine;
      if (engine !== firstEngine && !reportedMix) {
        const relativePath = path
          .relative(context.cwd || context.getCwd(), filename)
          .split(path.sep)
          .join("/");
        if (!Array.isArray(adapterFiles) || !adapterFiles.includes(relativePath)) {
          context.report({ node, messageId: "mixedZodVersions" });
          reportedMix = true;
        }
      }
    }

    return {
      ImportDeclaration: checkDeclaration,
      ExportNamedDeclaration: checkDeclaration,
      ExportAllDeclaration: checkDeclaration,
      CallExpression(node) {
        // Legacy ts-rest routers also live in feature index.ts files and src/lib/contracts/.
        if (
          contractPackage &&
          node.callee.type === "MemberExpression" &&
          !node.callee.computed &&
          node.callee.property.name === "router"
        ) {
          needsReference = true;
        }
      },
      "Program:exit"(node) {
        if (needsReference && !hasReference) {
          context.report({ node, messageId: "missingZodReference" });
        }
      },
    };
  },
});

export default rule;

import { posix as path } from "node:path";
import ts from "typescript";

import type {
  DeclarationFinding,
  DeclarationReport,
  VerifyPackageDeclarationsOptions,
} from "../../verifyPackageDeclarations";
import { isPlainObject } from "../json";
import { DECLARATION, readPackage } from "./readPackage";

const ROOT = "/package/";
const ZOD_IMPORTS = new Set([
  "zod",
  "zod/v3",
  "zod/v4",
  "zod/v4/core",
  "zod/v4/mini",
  "zod/mini",
  "zod/locales",
]);
const COMPILER_OPTIONS = { moduleResolution: ts.ModuleResolutionKind.NodeNext };

export function scanPackage(options: VerifyPackageDeclarationsOptions): DeclarationReport {
  const files = readPackage(options.packagePath);
  const manifest: unknown = JSON.parse(files.get("/package/package.json") ?? "null");
  if (!isPlainObject(manifest) || typeof manifest["name"] !== "string") {
    throw new TypeError("Expected an npm package with a name in package.json");
  }

  const dependencies = new Set(
    [manifest["dependencies"], manifest["peerDependencies"]]
      .filter(isPlainObject)
      .flatMap(Object.keys),
  );
  // Resolve against the archive alone. A file in the checkout can be missing from the publication.
  const host: ts.ModuleResolutionHost = {
    fileExists: (file) => files.has(file),
    readFile: (file) => files.get(file),
  };
  const findings: DeclarationFinding[] = [];
  let count = 0;
  for (const [file, text] of files) {
    if (!DECLARATION.test(file)) {
      continue;
    }
    count++;
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest);
    const mode = ts.getImpliedNodeFormatForFile(file, undefined, host, COMPILER_OPTIONS);
    visitSpecifiers(source, (reference) => {
      const { specifier, position } = reference;
      const reason = checkSpecifier({
        reference,
        file,
        host,
        mode,
        dependencies,
        allowedSpecifiers: options.allowedSpecifiers ?? [],
      });
      if (reason) {
        findings.push({
          file: file.slice(ROOT.length),
          line: source.getLineAndCharacterOfPosition(position).line + 1,
          specifier,
          reason,
        });
      }
    });
  }
  return {
    name: manifest["name"],
    files: count,
    findings,
    passed: count > 0 && findings.length === 0,
  };
}

interface Reference {
  specifier: string;
  position: number;
  kind: "module" | "path";
}

function checkSpecifier(params: {
  reference: Reference;
  file: string;
  host: ts.ModuleResolutionHost;
  mode: ts.ResolutionMode;
  dependencies: Set<string>;
  allowedSpecifiers: readonly string[];
}): string | undefined {
  const { reference, file, host, mode, dependencies, allowedSpecifiers } = params;
  const { specifier } = reference;
  if (/(^|\/)(node_modules|\.pnpm)(\/|$)|\\|^([a-z][\w+.-]*:|\/)/i.test(specifier)) {
    return "filesystem or protocol specifier";
  }
  if (reference.kind === "path" || /^\.{1,2}(\/|$)/.test(specifier)) {
    const target = path.resolve(path.dirname(file), specifier);
    if (!target.startsWith(ROOT)) {
      return "path escapes package";
    }
    const resolved =
      reference.kind === "path"
        ? target
        : ts.resolveModuleName(specifier, file, COMPILER_OPTIONS, host, undefined, undefined, mode)
            .resolvedModule?.resolvedFileName;
    if (!resolved?.startsWith(ROOT) || !host.fileExists(resolved)) {
      return "missing or external relative target";
    }
    return undefined;
  }

  const parts = specifier.split("/");
  const dependency = parts.slice(0, specifier.startsWith("@") ? 2 : 1).join("/");
  if (parts.some((part) => !part || part === "." || part === "..")) {
    return "invalid bare specifier";
  }
  if (!dependencies.has(dependency) && !allowedSpecifiers.includes(specifier)) {
    return "undeclared dependency";
  }
  if (dependency === "zod" && !ZOD_IMPORTS.has(specifier)) {
    return "unapproved Zod subpath";
  }
  return undefined;
}

function visitSpecifiers(source: ts.SourceFile, check: (reference: Reference) => void): void {
  for (const reference of source.referencedFiles) {
    check({ specifier: reference.fileName, position: reference.pos, kind: "path" });
  }
  for (const reference of source.typeReferenceDirectives) {
    check({ specifier: reference.fileName, position: reference.pos, kind: "module" });
  }

  function visit(node: ts.Node): void {
    const literal = moduleSpecifier(node);
    if (literal && ts.isStringLiteralLike(literal)) {
      check({ specifier: literal.text, position: literal.getStart(source), kind: "module" });
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
}

function moduleSpecifier(node: ts.Node): ts.Node | undefined {
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
    return node.moduleSpecifier;
  }
  if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
    return node.argument.literal;
  }
  if (ts.isExternalModuleReference(node)) {
    return node.expression;
  }
  if (
    ts.isCallExpression(node) &&
    (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
      (ts.isIdentifier(node.expression) && node.expression.text === "require"))
  ) {
    return node.arguments[0];
  }
  return undefined;
}

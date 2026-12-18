import type TypeScript from "@typescript/typescript6";

import { isPlainObject } from "../json";

function hasCompilerApi(value: unknown): value is typeof TypeScript {
  return isPlainObject(value) && typeof value["createSourceFile"] === "function";
}

export function loadCompiler(requirePeer: NodeJS.Require): typeof TypeScript {
  for (const name of ["@typescript/typescript6", "typescript"]) {
    let entry: string;
    try {
      entry = requirePeer.resolve(name);
    } catch (error) {
      if (isPlainObject(error) && error["code"] === "MODULE_NOT_FOUND") {
        continue;
      }
      throw error;
    }

    // Keep failures inside an installed peer distinct from an absent optional peer.
    const compiler: unknown = requirePeer(entry);
    if (hasCompilerApi(compiler)) {
      return compiler;
    }
  }

  throw new Error(
    "verify-package-declarations requires the TypeScript compiler API. Install it with npm install -D @typescript/typescript6.",
  );
}

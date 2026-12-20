import { execFileSync } from "node:child_process";
import path from "node:path";

it("loads the v4 entry point without Zod 3 or NestJS", () => {
  // Use a fresh module cache so imports from other tests cannot hide a dependency.
  const script = `
    import { registerHooks } from "node:module";
    registerHooks({
      resolve(specifier, context, nextResolve) {
        if (specifier === "zod" || specifier.startsWith("zod/v3") ||
            specifier === "@clipboard-health/contract-core" || specifier.startsWith("@nestjs/")) {
          throw new Error("Unexpected runtime dependency: " + specifier);
        }
        return nextResolve(specifier, context);
      },
    });
    await import("@clipboard-health/json-api-nestjs/v4");
  `;
  expect(() =>
    execFileSync(process.execPath, ["--import", "tsx", "--input-type=module", "--eval", script], {
      cwd: path.resolve(import.meta.dirname, "../../../.."),
      env: { ...process.env, TSX_TSCONFIG_PATH: "tsconfig.base.json" },
      stdio: "pipe",
    }),
  ).not.toThrow();
});

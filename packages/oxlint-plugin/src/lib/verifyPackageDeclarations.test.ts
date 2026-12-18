import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { verifyPackageDeclarations } from "../index";

const BIN = path.resolve(
  __dirname,
  "../../../../dist/packages/oxlint-plugin/src/bin/verifyPackageDeclarations.js",
);

describe("verifyPackageDeclarations", () => {
  let directory: string;

  beforeEach(() => {
    directory = mkdtempSync(path.join(tmpdir(), "declaration-fixture-"));
    writeFileSync(
      path.join(directory, "package.json"),
      JSON.stringify({
        name: "example-contract",
        version: "1.0.0",
        dependencies: { "@example/core": "1.0.0" },
        peerDependencies: { zod: "^3.25.76" },
        devDependencies: { "dev-only": "1.0.0" },
        exports: {
          ".": { import: "./dist/index.mjs", require: "./dist/index.cjs" },
          "./*": "./dist/*.js",
        },
        files: ["dist"],
        scripts: { prepack: "exit 1" },
      }),
    );
    mkdirSync(path.join(directory, "dist"));
    writeFileSync(path.join(directory, "excluded.d.ts"), 'export * from "never-published";');
  });

  afterEach(() => {
    rmSync(directory, { recursive: true, force: true });
  });

  function writeDeclaration(file: string, text: string): void {
    writeFileSync(path.join(directory, "dist", file), text);
  }

  function runCli(...args: string[]) {
    return spawnSync(process.execPath, [BIN, ...args], {
      cwd: directory,
      encoding: "utf8",
      timeout: 15_000,
    });
  }

  it("checks the same CJS, ESM and wildcard declarations in a directory and its npm tarball", async () => {
    for (const file of ["index.mjs", "index.cjs", "types.js", "other.cjs"]) {
      writeFileSync(path.join(directory, "dist", file), "");
    }
    writeDeclaration("index.d.mts", 'export * from "./types.js";');
    writeDeclaration("index.d.cts", 'import other = require("./other.cjs");');
    writeDeclaration("other.d.cts", 'export * from "@example/core/nested";');
    writeDeclaration(
      "types.d.ts",
      [
        '/// <reference path="./other.d.cts" />',
        'import type { ZodType } from "zod";',
        'export * from "zod/v3";',
        'export * from "zod/v4";',
        'export * from "zod/v4/core";',
        'export * from "zod/v4/mini";',
        'export * from "zod/mini";',
        'export * from "zod/locales";',
      ].join("\n"),
    );

    const report = await verifyPackageDeclarations({ packagePath: directory });
    expect(report).toEqual({ name: "example-contract", files: 4, findings: [], passed: true });
    execFileSync("npm", ["pack", "--ignore-scripts", "--silent"], { cwd: directory });
    const result = runCli("example-contract-1.0.0.tgz", "--json");
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual(report);
  });

  it("reports a node_modules path in an import type with a package-relative location", async () => {
    writeDeclaration(
      "index.d.ts",
      'export declare const route: {\n  body: import("node_modules/zod/index.cjs").ZodObject<{}>;\n};',
    );
    const report = await verifyPackageDeclarations({ packagePath: directory });
    expect(report.passed).toBe(false);
    expect(report.findings).toEqual([
      {
        file: "dist/index.d.ts",
        line: 2,
        specifier: "node_modules/zod/index.cjs",
        reason: "filesystem or protocol specifier",
      },
    ]);
  });

  it("rejects escaping references and relative imports missing from the packlist", async () => {
    writeDeclaration(
      "index.d.ts",
      [
        '/// <reference path="../../external.d.ts" />',
        '/// <reference path="../excluded.d.ts" />',
        'export * from "../../outside";',
        'export * from "../excluded";',
        'export * from "./missing.js";',
      ].join("\n"),
    );
    const report = await verifyPackageDeclarations({ packagePath: directory });
    expect(report.findings.map(({ reason }) => reason)).toEqual([
      "path escapes package",
      "missing or external relative target",
      "path escapes package",
      "missing or external relative target",
      "missing or external relative target",
    ]);
  });

  it("rejects undeclared imports, re-exports, require and type references, allowing only exact exceptions", async () => {
    writeDeclaration(
      "index.d.ts",
      [
        '/// <reference types="node" />',
        '/// <reference types="other" />',
        'import "dev-only";',
        'export * from "@example/missing/subpath";',
        'import x = require("undeclared");',
        'export type Extra = import("extra/allowed").Foo;',
        'export type Other = import("extra/other").Foo;',
      ].join("\n"),
    );
    const report = await verifyPackageDeclarations({
      packagePath: directory,
      allowedSpecifiers: ["node", "extra/allowed"],
    });
    expect(report.findings.map(({ specifier }) => specifier)).toEqual([
      "other",
      "dev-only",
      "@example/missing/subpath",
      "undeclared",
      "extra/other",
    ]);
  });

  it("keeps path and Zod restrictions even for allowed specifiers and prints human diagnostics", () => {
    writeDeclaration(
      "index.d.mts",
      [
        'export * from "zod/v4/classic";',
        'export * from ".pnpm/zod";',
        'export * from "file:///tmp/leak";',
        'export * from "/tmp/leak";',
        'export * from "C:/tmp/leak";',
        'export * from "extra";',
      ].join("\n"),
    );
    const result = runCli(
      ".",
      "--allow",
      "extra",
      "--allow",
      "zod/v4/classic",
      "--allow",
      "/tmp/leak",
    );
    expect(result.status).toBe(1);
    expect(result.stdout).toContain("files checked: 1, findings: 5");
    expect(result.stdout).toContain("dist/index.d.mts:1: unapproved Zod subpath: zod/v4/classic");
    expect(result.stdout).toContain(
      "dist/index.d.mts:4: filesystem or protocol specifier: /tmp/leak",
    );
  });

  it("fails when every declaration is excluded from the package", () => {
    const result = runCli(".", "--json");
    expect(result.status).toBe(1);
    expect(JSON.parse(result.stdout)).toEqual({
      name: "example-contract",
      files: 0,
      findings: [],
      passed: false,
    });
  });
});

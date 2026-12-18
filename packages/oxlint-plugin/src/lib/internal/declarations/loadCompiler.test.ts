import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";

import { loadCompiler } from "./loadCompiler";

describe("loadCompiler", () => {
  const compiler = createRequire(__filename).resolve("@typescript/typescript6");
  let directory: string;
  let requirePeer: NodeJS.Require;

  beforeEach(() => {
    directory = mkdtempSync(path.join(tmpdir(), "compiler-peers-"));
    requirePeer = createRequire(path.join(directory, "plugin.js"));
    mkdirSync(path.join(directory, "node_modules/@typescript"), { recursive: true });
  });

  afterEach(() => {
    rmSync(directory, { recursive: true, force: true });
  });

  it("prefers the dedicated compiler without loading typescript", () => {
    symlinkSync(compiler, path.join(directory, "node_modules/@typescript/typescript6.js"));
    writeFileSync(
      path.join(directory, "node_modules/typescript.js"),
      'throw new Error("unexpected load");',
    );

    expect(loadCompiler(requirePeer).createSourceFile).toBeTypeOf("function");
  });

  it("accepts a compiler installed under the typescript alias", () => {
    symlinkSync(compiler, path.join(directory, "node_modules/typescript.js"));

    expect(loadCompiler(requirePeer).createSourceFile).toBeTypeOf("function");
  });

  it("explains how to install the API when typescript only exports a version", () => {
    writeFileSync(path.join(directory, "node_modules/typescript.js"), 'exports.version = "7.1.2";');

    expect(() => loadCompiler(requirePeer)).toThrow("npm install -D @typescript/typescript6");
  });

  it("propagates missing dependencies inside an installed peer", () => {
    writeFileSync(
      path.join(directory, "node_modules/@typescript/typescript6.js"),
      'require("./missing");',
    );
    symlinkSync(compiler, path.join(directory, "node_modules/typescript.js"));

    expect(() => loadCompiler(requirePeer)).toThrow("Cannot find module './missing'");
  });
});

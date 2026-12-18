#!/usr/bin/env node

import path from "node:path";
import { parseArgs } from "node:util";

import { scanPackage } from "../lib/internal/declarations/scanPackage";
import { runCli } from "../lib/internal/runCli";

const USAGE =
  "Usage: verify-package-declarations <packageDir|tarball> [--json] [--allow <specifier>]...\n";

runCli(({ args, cwd, write }) => {
  const { positionals, values } = parseArgs({
    args: [...args],
    allowPositionals: true,
    options: {
      allow: { type: "string", multiple: true },
      json: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
  const [input] = positionals;
  if (values.help || !input || positionals.length !== 1) {
    write(USAGE);
    return { exitCode: values.help ? 0 : 2 };
  }

  const report = scanPackage({
    packagePath: path.resolve(cwd, input),
    allowedSpecifiers: values.allow ?? [],
  });
  const { name, files, findings } = report;
  if (values.json) {
    write(`${JSON.stringify(report, undefined, 2)}\n`);
  } else {
    const summary =
      files === 0
        ? "no declarations packed"
        : `files checked: ${files}, findings: ${findings.length}`;
    write(`${name}: ${summary}\n`);
    for (const { file, line, specifier, reason } of findings) {
      write(`${file}:${line}: ${reason}: ${specifier}\n`);
    }
  }
  return { exitCode: report.passed ? 0 : 1 };
});

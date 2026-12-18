import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { listSync } from "tar";

export const DECLARATION = /\.d\.[cm]?ts$/;

export function readPackage(packagePath: string): Map<string, string> {
  if (!statSync(packagePath).isDirectory()) {
    return readArchive(packagePath);
  }

  const directory = mkdtempSync(path.join(tmpdir(), "verify-declarations-"));
  try {
    // Let npm apply files, ignore rules and mandatory inclusions exactly as it does at publish time.
    execFileSync("npm", ["pack", path.resolve(packagePath), "--ignore-scripts", "--silent"], {
      cwd: directory,
    });
    const [archive] = readdirSync(directory);
    if (!archive) {
      throw new Error(`npm pack produced no archive for ${packagePath}`);
    }
    return readArchive(path.join(directory, archive));
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
}

function readArchive(file: string): Map<string, string> {
  // Keep the full packlist for resolution, but only read declarations and package metadata.
  const files = new Map<string, string>();
  listSync({
    file,
    strict: true,
    onEntry: (entry) => {
      if (entry.type === "File" && entry.path.startsWith("package/")) {
        const name = `/${entry.path}`;
        files.set(
          name,
          DECLARATION.test(name) || name.endsWith("/package.json") ? entry.text() : "",
        );
      }
    },
  });
  return files;
}

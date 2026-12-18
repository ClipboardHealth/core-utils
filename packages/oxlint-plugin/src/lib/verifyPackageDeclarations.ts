export interface VerifyPackageDeclarationsOptions {
  /** Built package directory or npm tarball. */
  packagePath: string;
  /** Exact bare specifiers allowed in addition to declared dependencies and peers. */
  allowedSpecifiers?: readonly string[];
}

export interface DeclarationFinding {
  file: string;
  line: number;
  specifier: string;
  reason: string;
}

export interface DeclarationReport {
  name: string;
  files: number;
  passed: boolean;
  findings: DeclarationFinding[];
}

/** Rejects on unreadable inputs. A package passes when it has declarations and no findings. */
export async function verifyPackageDeclarations(
  options: VerifyPackageDeclarationsOptions,
): Promise<DeclarationReport> {
  // Ordinary lint runs don't need the optional TypeScript peer.
  const { scanPackage } = await import("./internal/declarations/scanPackage");
  return scanPackage(options);
}

import { isRecord } from "../objects/isRecord";

export interface ZodIssueLike {
  readonly message: string;
  readonly path: readonly PropertyKey[];
}

export interface ZodErrorLike {
  readonly issues: readonly ZodIssueLike[];
}

/** Recognizes Zod errors across versions and module copies without relying on a shared constructor. */
export function isZodErrorLike(value: unknown): value is ZodErrorLike {
  if (!isRecord(value)) {
    return false;
  }

  const { name, issues } = value;
  if ((name !== "ZodError" && name !== "$ZodError") || !Array.isArray(issues)) {
    return false;
  }

  for (const issue of issues) {
    if (!isZodIssueLike(issue)) {
      return false;
    }
  }

  return true;
}

function isZodIssueLike(issue: unknown): issue is ZodIssueLike {
  if (!isRecord(issue)) {
    return false;
  }

  const { message, path } = issue;
  if (typeof message !== "string" || !Array.isArray(path)) {
    return false;
  }

  for (const key of path) {
    if (typeof key !== "string" && typeof key !== "number" && typeof key !== "symbol") {
      return false;
    }
  }

  return true;
}

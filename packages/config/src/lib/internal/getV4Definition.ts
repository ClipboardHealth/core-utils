import { isRecord } from "@clipboard-health/util-ts";

export function getV4Definition(schema: unknown): Record<string, unknown> | undefined {
  if (!isRecord(schema) || !isRecord(schema["_zod"])) {
    return undefined;
  }

  const { def, run } = schema["_zod"];
  if (!isRecord(def) || typeof def["type"] !== "string" || typeof run !== "function") {
    return undefined;
  }

  return def;
}

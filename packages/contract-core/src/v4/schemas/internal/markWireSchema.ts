import type { $ZodType } from "zod/v4/core";

const WIRE_SCHEMA = Symbol.for("@clipboard-health/contract-core/wire/v1");

/** Zod copies enumerable definition properties when cloning a schema for a check. */
export function markWireSchema<T extends $ZodType>(
  schema: T,
  kind: "date-time" | "comma-separated-array",
): T {
  Object.defineProperty(schema._zod.def, WIRE_SCHEMA, { value: kind, enumerable: true });
  return schema;
}

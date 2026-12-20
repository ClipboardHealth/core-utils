import { z } from "zod/v4";
import type { $ZodType, input } from "zod/v4/core";

import { markWireSchema } from "./internal/markWireSchema";

export function commaSeparatedArray<T extends $ZodType>(itemSchema: T) {
  const schema = z.preprocess(
    (value: string | input<T>[]) => (typeof value === "string" ? value.split(",") : value),
    z.array(itemSchema),
  );
  return markWireSchema(schema, "comma-separated-array");
}

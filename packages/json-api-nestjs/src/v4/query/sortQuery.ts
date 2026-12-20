import { z } from "zod/v4";

import { splitString } from "../../lib/internal/splitString";
import type { Field } from "../../lib/types";

export function sortQuery<const FieldT extends readonly [Field, ...Field[]]>(fields: FieldT) {
  const fieldSet = new Set(fields);
  return {
    sort: z
      .preprocess(
        (value: string | readonly (`-${FieldT[number]}` | FieldT[number])[]) => splitString(value),
        z.string().array().min(1).max(100),
      )
      .superRefine((value, context) => {
        for (const field of value) {
          if (!fieldSet.has(field.startsWith("-") ? field.slice(1) : field)) {
            context.addIssue({
              code: "custom",
              message: `Invalid sort field: '${field}'`,
              path: ["sort", field],
            });
          }
        }
      })
      .transform((value) => value as Array<`-${FieldT[number]}` | FieldT[number]>)
      .optional(),
  };
}

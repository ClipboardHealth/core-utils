import { z } from "zod/v4";
import type { $ZodType } from "zod/v4/core";

import type { DocumentRelationshipPaths } from "../../lib/internal/queryTypes";
import { splitString } from "../../lib/internal/splitString";
import type { JsonApiDocument } from "../../lib/types";

/**
 * Recursively traverse the JSON:API document to build a list of all possible relationship paths up
 * to the specified depth, which prevents stack overflow for circular relationships. Use the result
 * in `include` queries
 *
 * @template MapT - A map of ApiType to Zod schemas.
 * @template DocumentT - The JSON:API document.
 * @template Depth - The maximum depth for recursive relationship traversal.
 * @template Prefix - The prefix for nested relationship paths.
 */
export type RelationshipPaths<
  MapT extends Record<string, $ZodType>,
  DocumentT extends JsonApiDocument,
  Depth extends number = 5,
  Prefix extends string = "",
> = DocumentRelationshipPaths<{ [K in keyof MapT]: z.output<MapT[K]> }, DocumentT, Depth, Prefix>;

export function includeQuery<const FieldT extends readonly string[]>(fields: FieldT) {
  const fieldSet = new Set(fields);

  return {
    include: z
      .preprocess(
        (value: string | readonly FieldT[number][]) => splitString(value),
        z.string().array().min(1).max(100),
      )
      .superRefine((value, context) => {
        for (const field of value) {
          if (!fieldSet.has(field)) {
            context.addIssue({
              code: "custom",
              message: `Invalid include field: '${field}'`,
              path: ["include", field],
            });
          }
        }
      })
      .transform((value) => value as Array<FieldT[number]>)
      .optional(),
  };
}

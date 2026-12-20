import { z } from "zod/v4";

import { splitString } from "../../lib/internal/splitString";
import type { FieldsMap } from "../../lib/internal/queryTypes";

export type { AttributeFields, FieldsMap } from "../../lib/internal/queryTypes";

export type FieldsSchema<MapT extends FieldsMap> = {
  [K in keyof MapT]: z.ZodOptional<
    z.ZodPipe<
      z.ZodTransform<unknown, string | readonly MapT[K][number][]>,
      z.ZodArray<z.ZodEnum<{ [P in MapT[K][number]]: P }>>
    >
  >;
};

export function fieldsQuery<const MapT extends FieldsMap>(parameters: Readonly<MapT>) {
  const fieldSchemas = Object.fromEntries(
    Object.entries(parameters).map(([apiType, fields]: [keyof MapT, MapT[keyof MapT]]) => [
      apiType,
      z
        .preprocess(
          (value: string | readonly MapT[keyof MapT][number][]) => splitString(value),
          z.enum(fields).array().min(1).max(100),
        )
        .optional(),
    ]),
  ) as FieldsSchema<MapT>;

  return {
    fields: z.object(fieldSchemas).strict().optional(),
  };
}

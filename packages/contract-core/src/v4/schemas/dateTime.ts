import { z } from "zod/v4";

import { markWireSchema } from "./internal/markWireSchema";

export function dateTimeSchema() {
  const schema = z
    .union([z.iso.datetime({ offset: true }), z.date()])
    .transform((value) => (value instanceof Date ? value : new Date(value)));
  return markWireSchema(schema, "date-time");
}

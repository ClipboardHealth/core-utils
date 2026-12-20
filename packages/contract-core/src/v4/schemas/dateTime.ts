import { z } from "zod/v4";

import { markWireSchema } from "./internal/markWireSchema";

export function dateTimeSchema() {
  // Zod 4 requires a colon in UTC offsets. The v3 wire format also accepts ±HHMM.
  const timestamp = z
    .string()
    .overwrite((value) => value.replace(/([+-]\d{2})(\d{2})$/, "$1:$2"))
    .check(z.iso.datetime({ offset: true }));
  const schema = z
    .union([timestamp, z.date()])
    .transform((value) => (value instanceof Date ? value : new Date(value)));
  return markWireSchema(schema, "date-time");
}

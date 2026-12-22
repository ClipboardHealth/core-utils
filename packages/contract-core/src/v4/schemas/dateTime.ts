import { z } from "zod/v4";

import { markWireSchema } from "./internal/markWireSchema";

// The wire format allows minute precision and leaves offset ranges to the Date constructor.
const date = z.regexes.date.source.slice(1, -1);
const time = z.regexes.time({}).source.slice(1, -1);
const pattern = new RegExp(`^${date}T(?:${time}(?:Z|([+-]\\d{2}:\\d{2})))$`);
const iso = z.iso.datetime({ offset: true });

export function dateTimeSchema() {
  // Zod 4 requires a colon in UTC offsets. The v3 wire format also accepts ±HHMM.
  const timestamp = z
    .string()
    .overwrite((value) => value.replace(/([+-]\d{2})(\d{2})$/, "$1:$2"))
    .check(iso.clone({ ...iso.def, pattern }));
  const schema = z
    .union([timestamp, z.date()])
    .transform((value) => (value instanceof Date ? value : new Date(value)));
  return markWireSchema(schema, "date-time");
}

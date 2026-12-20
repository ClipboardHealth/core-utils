import { nonEmptyString } from "@clipboard-health/contract-core/v4";
import { z } from "zod/v4";

import { PAGINATION, toNumber } from "../../lib/internal/pagination";

export { PAGINATION };

export function cursorPaginationQuery(
  parameters?: Readonly<{ size: { default?: number; maximum?: number } }>,
) {
  const { size } = PAGINATION;
  const { default: defaultSize = size.default, maximum = size.maximum } = parameters?.size ?? {};

  return {
    page: z
      .object({
        cursor: nonEmptyString.optional(),
        size: z
          .preprocess(toNumber, z.number().int().positive().max(maximum))
          .prefault(defaultSize),
      })
      .strict()
      .prefault({}),
  };
}

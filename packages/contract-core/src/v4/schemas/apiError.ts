import { z } from "zod/v4";
import type { $ZodType } from "zod/v4/core";

import { nonEmptyString } from "./nonEmptyString";

/**
 * @see {@link https://jsonapi.org/format/#error-objects Error Objects}
 */
export const apiError = z.object({
  code: nonEmptyString,
  detail: z.string().optional(),
  id: nonEmptyString,
  status: nonEmptyString,
  title: z.string().optional(),
});

/**
 * @see {@link https://jsonapi.org/format/#errors Errors}
 */
export const apiErrors = apiErrorsWith(apiError);

export const apiErrorSource = z.object({
  pointer: z.string().optional(),
  parameter: z.string().optional(),
  header: z.string().optional(),
});

export function apiErrorsWith<ErrorSchema extends $ZodType<ApiError>>(error: ErrorSchema) {
  return z.object({
    errors: z.array(error).min(0).max(100),
  });
}

/**
 * @see {@link https://jsonapi.org/format/#error-objects Error Objects}
 */
export type ApiError = z.infer<typeof apiError>;

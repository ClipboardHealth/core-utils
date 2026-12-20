import { z } from "zod/v4";

/**
 * A non-empty string Zod schema.
 */
export const nonEmptyString = z.string().min(1);

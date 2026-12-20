import { z } from "zod/v4";

/**
 * A MongoDB ObjectId string.
 */
export const objectId = z.coerce
  .string<string>()
  .regex(/^[\dA-Fa-f]{24}$/, "Must be a valid ObjectId");

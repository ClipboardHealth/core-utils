import { z } from "zod/v3";

/**
 * A MongoDB ObjectId string.
 */
export const objectId = z.coerce.string().regex(/^[\dA-Fa-f]{24}$/, "Must be a valid ObjectId");

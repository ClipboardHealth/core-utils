import { z } from "zod/v3";

/**
 * A UUID string.
 */
export const uuid = z.string().uuid();

import { z } from "zod/v4";

/**
 * A UUID string.
 */
export const uuid = z.guid();

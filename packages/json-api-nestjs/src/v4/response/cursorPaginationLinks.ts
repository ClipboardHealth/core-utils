import { z } from "zod/v4";

export const cursorPaginationLinks = z.object({
  next: z.string().optional(),
  prev: z.string().optional(),
  nextCursor: z.string().optional(),
  prevCursor: z.string().optional(),
});

export type CursorPaginationLinks = z.infer<typeof cursorPaginationLinks>;

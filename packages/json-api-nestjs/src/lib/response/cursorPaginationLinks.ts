import { z } from "zod/v3";

/**
 * Zod schema for the `links` of a cursor-paginated response. Every field is optional because the
 * server omits a link it doesn't have. It isn't strict, so clients keep parsing when the server adds
 * a link. Call `.extend(...)` to add a field such as `self` or `.optional()` when `links` may be absent.
 *
 * @see {@link https://jsonapi.org/format/#fetching-pagination JSON:API pagination}
 */
export const cursorPaginationLinks = z.object({
  next: z.string().optional(),
  prev: z.string().optional(),
  nextCursor: z.string().optional(),
  prevCursor: z.string().optional(),
});

export type CursorPaginationLinks = z.infer<typeof cursorPaginationLinks>;

import { expectTypeOf } from "vitest";

import { cursorPaginationLinks, type CursorPaginationLinks } from "../../index";
import {
  cursorPaginationLinks as cursorPaginationLinksV4,
  type CursorPaginationLinks as CursorPaginationLinksV4,
} from "../../v4/index";

describe("cursorPaginationLinks", () => {
  it("infers the same type from both entry points", () => {
    expectTypeOf<CursorPaginationLinks>().toEqualTypeOf<CursorPaginationLinksV4>();
    expectTypeOf<CursorPaginationLinks>().toEqualTypeOf<{
      next?: string | undefined;
      nextCursor?: string | undefined;
      prev?: string | undefined;
      prevCursor?: string | undefined;
    }>();
  });

  it.each([
    { name: "zod/v3", schema: cursorPaginationLinks },
    { name: "zod/v4", schema: cursorPaginationLinksV4 },
  ])("strips an unknown link with $name", ({ schema }) => {
    expect(schema.parse({ next: "/users?page[cursor]=b", self: "/users" })).toStrictEqual({
      next: "/users?page[cursor]=b",
    });
  });
});

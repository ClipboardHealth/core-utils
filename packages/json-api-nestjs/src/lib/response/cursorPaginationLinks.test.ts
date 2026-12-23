import { expectTypeOf } from "vitest";

import {
  cursorPaginationLinks as cursorPaginationLinksV4,
  type CursorPaginationLinks as CursorPaginationLinksV4,
} from "../../v4/response/cursorPaginationLinks";
import { cursorPaginationLinks, type CursorPaginationLinks } from "./cursorPaginationLinks";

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

  describe.each([
    { name: "zod/v3", schema: cursorPaginationLinks },
    { name: "zod/v4", schema: cursorPaginationLinksV4 },
  ])("with $name", ({ schema }) => {
    it("parses an empty object", () => {
      expect(schema.parse({})).toStrictEqual({});
    });

    it("parses all four links", () => {
      const input = {
        next: "/users?page[cursor]=b",
        prev: "/users?page[cursor]=a",
        nextCursor: "b",
        prevCursor: "a",
      };

      expect(schema.parse(input)).toStrictEqual(input);
    });

    it("strips an unknown link", () => {
      expect(schema.parse({ next: "/users?page[cursor]=b", self: "/users" })).toStrictEqual({
        next: "/users?page[cursor]=b",
      });
    });

    it("rejects a null link", () => {
      expect(schema.safeParse({ next: null }).success).toBe(false);
    });
  });
});

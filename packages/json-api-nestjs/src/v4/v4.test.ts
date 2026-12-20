import { booleanString } from "@clipboard-health/contract-core/v4";
import { expectTypeOf } from "vitest";
import { z } from "zod/v4";
import { z as mini } from "zod/v4-mini";

import {
  cursorPaginationQuery,
  fieldsQuery,
  type FilterMap,
  filterQuery,
  includeQuery,
  type RelationshipPaths,
  sortQuery,
} from "./index";

describe(cursorPaginationQuery, () => {
  const query = z.object(cursorPaginationQuery());

  it("defaults a missing page or size and coerces numeric strings", () => {
    expect(query.parse({})).toStrictEqual({ page: { size: 20 } });
    expect(query.parse({ page: { cursor: "abc" } })).toStrictEqual({
      page: { cursor: "abc", size: 20 },
    });
    expect(query.parse({ page: { size: "200" } })).toStrictEqual({ page: { size: 200 } });
  });

  it("validates custom defaults and page sizes against the same maximum", () => {
    const custom = z.object(cursorPaginationQuery({ size: { default: 1, maximum: 5 } }));
    expect(custom.parse({})).toStrictEqual({ page: { size: 1 } });
    expect(custom.parse({ page: { size: 5 } })).toStrictEqual({ page: { size: 5 } });
    expect(custom.safeParse({ page: { size: 6 } }).success).toBe(false);
    const invalid = z.object(cursorPaginationQuery({ size: { default: 6, maximum: 5 } }));
    expect(invalid.safeParse({}).success).toBe(false);
    expect(invalid.safeParse({ page: {} }).success).toBe(false);
  });

  it.each([
    { cursor: "" },
    { offset: 1 },
    { size: 0 },
    { size: -1 },
    { size: "1.5" },
    { size: "bad" },
    { size: 201 },
    { size: Object.create(null) },
  ])("rejects invalid pages without throwing (%#)", (page) => {
    expect(query.safeParse({ page }).success).toBe(false);
  });
});

describe("optional query parameters", () => {
  const query = z.object({
    ...includeQuery(["posts", "posts.comments"]),
    ...sortQuery(["name", "age"]),
    ...fieldsQuery({ user: ["name", "age"], post: ["title"] }),
  });

  it("allows omitted keys in both the input and the parsed result", () => {
    const input: z.input<typeof query> = {};
    const output: z.output<typeof query> = {};
    expect(query.parse(input)).toStrictEqual(output);
    expect(query.parse({ fields: {} })).toStrictEqual({ fields: {} });
  });

  it("parses comma-separated values and preserves literal field types", () => {
    const result = query.parse({
      include: "posts,posts.comments",
      sort: "-age,name",
      fields: { user: "name,age" },
    });
    expect(result).toStrictEqual({
      include: ["posts", "posts.comments"],
      sort: ["-age", "name"],
      fields: { user: ["name", "age"] },
    });
    expectTypeOf(result.sort).toEqualTypeOf<Array<"age" | "-age" | "name" | "-name"> | undefined>();
    expectTypeOf(result.fields?.user).toEqualTypeOf<Array<"name" | "age"> | undefined>();
  });

  it("accepts arrays and nested relationship paths from mini schemas", () => {
    const post = mini.object({
      data: mini.object({
        relationships: mini.object({
          comments: mini.object({ data: mini.object({ type: mini.literal("comment") }) }),
        }),
      }),
    });
    type Paths = RelationshipPaths<
      { post: typeof post; comment: typeof post },
      { data: { relationships: { posts: { data: { type: "post" } } } } },
      2
    >;
    expectTypeOf<Paths>().toEqualTypeOf<"posts" | "posts.comments">();
    const input = { include: ["posts.comments"], sort: ["age"], fields: { post: ["title"] } };
    expect(query.parse(input)).toStrictEqual(input);
  });

  it.each([
    { include: "posts.unknown" },
    { include: [] },
    { include: Array.from({ length: 101 }, () => "posts") },
    { sort: "--age" },
    { sort: "missing" },
    { sort: [] },
    { fields: { user: "title" } },
    { fields: { missing: "name" } },
    { fields: { post: [] } },
  ])("rejects unknown fields and invalid lists (%#)", (input) => {
    expect(query.safeParse(input).success).toBe(false);
  });
});

describe(filterQuery, () => {
  const filters = {
    age: { filters: ["eq", "ne", "gt", "gte", "lt", "lte"], schema: z.coerce.number().int() },
    name: { filters: ["search"], schema: mini.string() },
    active: { filters: ["eq"], schema: booleanString },
  } as const satisfies FilterMap;
  const query = z.object(filterQuery(filters));

  it("combines operators, splits lists, and keeps commas in searches", () => {
    const result = query.parse({
      filter: {
        age: { eq: "10,20", ne: "14", gt: "5", gte: "6", lt: "30", lte: "29" },
        name: { search: "Smith, Jr." },
        active: "true",
      },
    });
    expect(result).toStrictEqual({
      filter: {
        age: { eq: [10, 20], ne: [14], gt: [5], gte: [6], lt: [30], lte: [29] },
        name: { search: ["Smith, Jr."] },
        active: { eq: ["true"] },
      },
    });
    expectTypeOf(result.filter?.age?.eq).toEqualTypeOf<number[] | undefined>();
    expectTypeOf(result.filter?.name?.search).toEqualTypeOf<string[] | undefined>();
  });

  it("allows partial filters and combines implicit equality with explicit operators", () => {
    expect(query.parse({})).toStrictEqual({});
    expect(query.parse({ filter: { age: [{ gt: "3" }, "5"] } })).toStrictEqual({
      filter: { age: { gt: [3], eq: [5] } },
    });
  });

  it.each([
    { unknown: "1" },
    { active: "yes" },
    { age: "1.5" },
    { age: { search: "1" } },
    { name: { eq: "John" } },
  ])("rejects unknown filters, unsupported operators, and invalid values (%#)", (filter) => {
    expect(query.safeParse({ filter }).success).toBe(false);
  });
});

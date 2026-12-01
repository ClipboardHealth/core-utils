import { describe, expect, it } from "vitest";
import { z } from "zod";

import { sanitizeIssue } from "./sanitizeIssue";

const OBJECT = z.object({ name: z.string() });
/** What a Zod v3 schema from another module instance (ESM vs CommonJS) carries. */
const FOREIGN_ZOD = { "~standard": { vendor: "zod" } };

describe(sanitizeIssue, () => {
  it.each([
    OBJECT.optional(),
    OBJECT.nullable(),
    OBJECT.default({ name: "default" }),
    OBJECT.transform((value) => value),
    OBJECT.refine(() => true),
    z.preprocess((value) => value, OBJECT),
    OBJECT.pipe(OBJECT),
    z.lazy(() => OBJECT),
    OBJECT.brand("profile"),
    OBJECT.catch({ name: "fallback" }),
    OBJECT.readonly(),
    z.promise(OBJECT),
    z.union([z.object({ other: z.number() }), OBJECT]),
    z.discriminatedUnion("type", [
      OBJECT.extend({ type: z.literal("profile") }),
      z.object({ type: z.literal("other") }),
    ]),
    z.intersection(z.object({ other: z.number() }), OBJECT),
  ])("retains known object keys through %s", (schema) => {
    expect(sanitizeIssue({ message: "private", path: ["name"] }, schema)).toEqual({ path: "name" });
  });

  it.each([
    { schema: z.record(z.number()), path: ["patient@example.com"], expected: "*" },
    { schema: z.record(OBJECT), path: ["patient@example.com", "name"], expected: "*.name" },
    {
      schema: z.object({}).catchall(OBJECT),
      path: ["patient@example.com", "name"],
      expected: "*.name",
    },
    { schema: z.object({}).passthrough(), path: ["patient@example.com", "name"], expected: "*.*" },
    { schema: OBJECT, path: ["unknown", "name"], expected: "*.*" },
    { schema: z.union([OBJECT, z.record(z.string())]), path: ["unknown"], expected: "*" },
    { schema: z.array(OBJECT), path: [0, "name"], expected: "0.name" },
    { schema: z.array(OBJECT), path: ["unknown", "name"], expected: "*.*" },
    { schema: z.tuple([OBJECT]), path: [0, "name"], expected: "0.name" },
    { schema: z.tuple([]).rest(OBJECT), path: [1, "name"], expected: "1.name" },
    { schema: z.tuple([]), path: [1, "name"], expected: "1.*" },
    { schema: z.tuple([]), path: ["unknown"], expected: "*" },
    { schema: z.map(OBJECT, OBJECT), path: [0, "key", "name"], expected: "*.*.name" },
    { schema: z.map(OBJECT, OBJECT), path: [0, "value", "name"], expected: "*.*.name" },
    { schema: undefined, path: ["private", 1, "name"], expected: "*.*.*" },
    {
      schema: { "~standard": { vendor: "other" } },
      path: [{ key: "private" }, { key: 2 }],
      expected: "*.*",
    },
    { schema: OBJECT, path: ["toString"], expected: "*" },
    { schema: OBJECT, path: [123_456], expected: "*" },
    { schema: z.set(OBJECT), path: [3], expected: "*" },
    {
      schema: { ...FOREIGN_ZOD, _def: { typeName: "ZodObject" }, shape: { name: z.string() } },
      path: ["name"],
      expected: "name",
    },
    {
      schema: { _def: { typeName: "ZodObject" }, shape: { name: z.string() } },
      path: ["name"],
      expected: "*",
    },
    {
      schema: {
        "~standard": { vendor: "other" },
        _def: { typeName: "ZodObject" },
        shape: { name: z.string() },
      },
      path: ["name"],
      expected: "*",
    },
    {
      schema: { ...FOREIGN_ZOD, _def: { typeName: "ZodObject" }, shape: undefined },
      path: ["name"],
      expected: "*",
    },
    {
      schema: { ...FOREIGN_ZOD, _def: { typeName: "ZodObject" }, shape: [] },
      path: ["name"],
      expected: "*",
    },
    {
      schema: { ...FOREIGN_ZOD, _def: { typeName: "ZodUnion", options: undefined } },
      path: ["name"],
      expected: "*",
    },
    {
      schema: { ...FOREIGN_ZOD, _def: { typeName: "ZodLazy", getter: undefined } },
      path: ["name"],
      expected: "*",
    },
    {
      schema: { ...FOREIGN_ZOD, _def: { typeName: "ZodTuple", items: undefined } },
      path: [0],
      expected: "*",
    },
    {
      schema: { ...FOREIGN_ZOD, _def: { type: "object" }, shape: { name: z.string() } },
      path: ["name"],
      expected: "*",
    },
    {
      schema: { ...FOREIGN_ZOD, _def: { typeName: "OtherSchema" }, shape: { name: z.string() } },
      path: ["name"],
      expected: "*",
    },
    { schema: { ...FOREIGN_ZOD, _def: undefined }, path: ["name"], expected: "*" },
  ])("sanitizes $expected", ({ schema, path, expected }) => {
    expect(sanitizeIssue({ message: "private", path }, schema)).toEqual({ path: expected });
  });

  it("terminates recursive wrappers and retains reachable branch keys", () => {
    const schema: z.ZodType = z.lazy(() => z.union([schema, OBJECT]));
    expect(sanitizeIssue({ message: "private", path: ["name"] }, schema)).toEqual({ path: "name" });
  });

  it("traverses 40 recursive union links without multiplying schema candidates", () => {
    const node: z.ZodType = z.lazy(() =>
      z.discriminatedUnion("type", [
        z.object({ type: z.literal("worker"), next: node.optional(), name: z.string() }),
        z.object({ type: z.literal("workplace"), next: node.optional(), name: z.string() }),
      ]),
    );
    const path = [...Array.from({ length: 40 }, () => "next"), "name", "private"];
    const started = performance.now();
    expect(sanitizeIssue({ message: "private", path }, node)).toEqual({
      path: `${"next.".repeat(40)}name.*`,
    });
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it("bounds fresh lazy factories across the whole path and masks the exhausted tail", () => {
    function createNode(): z.ZodType {
      return z.lazy(() =>
        z.discriminatedUnion("type", [
          z.object({ type: z.literal("worker"), next: createNode(), name: z.string() }),
          z.object({ type: z.literal("workplace"), next: createNode(), name: z.string() }),
        ]),
      );
    }
    const path = [...Array.from({ length: 25 }, () => "next"), "name", "private"];
    const started = performance.now();
    const result = sanitizeIssue({ message: "private", path }, createNode());
    expect(result.path).toBe(
      `${"next.".repeat(7)}${Array.from({ length: 20 }, () => "*").join(".")}`,
    );
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it("stops visiting union options once the work budget runs out", () => {
    const visited = new Set<PropertyKey>();
    const options = new Proxy(
      Array.from({ length: 5000 }, () => z.object({ name: z.string() })),
      {
        get(target, key, receiver) {
          if (typeof key === "string" && /^\d+$/.test(key)) {
            visited.add(key);
          }
          return Reflect.get(target, key, receiver) as unknown;
        },
      },
    );
    const schema = { ...FOREIGN_ZOD, _def: { typeName: "ZodUnion", options } };
    expect(sanitizeIssue({ message: "private", path: ["name"] }, schema)).toEqual({ path: "*" });
    expect(visited.size).toBeLessThan(1100);
  });

  it("retains verified keys in rejected set elements while masking their positions", () => {
    const schema = z.set(OBJECT);
    const result = schema.safeParse(new Set([{ name: 1 }]));
    expect(result.success).toBe(false);
    if (result.success) {
      throw new Error("Expected invalid set element");
    }
    expect(result.error.issues.map((issue) => sanitizeIssue(issue, schema))).toEqual([
      { path: "*.name", code: "invalid_type" },
    ]);
  });

  it("omits absent paths and non-string codes", () => {
    const numericCode = { message: "private", code: 42 };
    const stringCode = { message: "private", code: "custom" };
    expect(sanitizeIssue(numericCode, undefined)).toEqual({ path: "" });
    expect(sanitizeIssue(stringCode, undefined)).toEqual({
      path: "",
      code: "custom",
    });
  });
});

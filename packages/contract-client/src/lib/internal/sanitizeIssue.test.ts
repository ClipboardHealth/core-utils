import { describe, expect, it } from "vitest";
import { z } from "zod/v3";
import { z as z4 } from "zod/v4";
import * as z4Mini from "zod/v4-mini";

import { sanitizeIssue } from "./sanitizeIssue";

const OBJECT = z.object({ name: z.string() });
/** What a Zod schema from another module instance (ESM vs CommonJS) carries. */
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
    {
      schema: z.lazy(() => {
        throw new Error("private");
      }),
      path: ["name"],
      expected: "*",
    },
    { schema: z.record(OBJECT), path: [Symbol("private"), "name"], expected: "*.name" },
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
        get(target, key, receiver): unknown {
          if (typeof key === "string" && /^\d+$/.test(key)) {
            visited.add(key);
          }
          return Reflect.get(target, key, receiver);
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

  describe("zod/v4 classic and mini", () => {
    const OBJECT_V4 = z4.object({ name: z4.string() });
    const OBJECT_MINI = z4Mini.object({ name: z4Mini.string() });
    const foreignInternals = { run: OBJECT_MINI._zod.run };

    it.each([
      OBJECT_V4.optional(),
      OBJECT_V4.nullable(),
      OBJECT_V4.nonoptional(),
      OBJECT_V4.default({ name: "default" }),
      OBJECT_V4.prefault({ name: "prefault" }),
      OBJECT_V4.transform((value) => value),
      OBJECT_V4.refine(() => true),
      z4.preprocess((value) => value, OBJECT_V4),
      OBJECT_V4.pipe(OBJECT_V4),
      z4.lazy(() => OBJECT_V4),
      OBJECT_V4.brand<"profile">(),
      OBJECT_V4.catch({ name: "fallback" }),
      OBJECT_V4.readonly(),
      z4.promise(OBJECT_V4),
      z4.union([z4.object({ other: z4.number() }), OBJECT_V4]),
      z4.discriminatedUnion("type", [
        OBJECT_V4.extend({ type: z4.literal("profile") }),
        z4.object({ type: z4.literal("other") }),
      ]),
      z4.intersection(z4.object({ other: z4.number() }), OBJECT_V4),
      z4Mini.lazy(() => OBJECT_MINI),
      z4Mini.pipe(OBJECT_MINI, OBJECT_MINI),
      z4Mini.intersection(OBJECT_MINI, z4Mini.object({ other: z4Mini.number() })),
      z4Mini.optional(OBJECT_MINI),
      z4Mini.nullable(OBJECT_MINI),
      z4Mini.readonly(OBJECT_MINI),
      z4Mini.union([z4Mini.object({ other: z4Mini.number() }), OBJECT_MINI]),
    ])("retains known object keys through v4 wrapper %#", (schema) => {
      expect(sanitizeIssue({ message: "private", path: ["name"] }, schema)).toEqual({
        path: "name",
      });
    });

    it.each([
      { schema: z4Mini.array(OBJECT_MINI), path: [{ key: 0 }, "name"], expected: "0.name" },
      { schema: z4Mini.tuple([OBJECT_MINI]), path: [0, "name"], expected: "0.name" },
      {
        schema: z4Mini.record(z4Mini.string(), OBJECT_MINI),
        path: ["private", "name"],
        expected: "*.name",
      },
      {
        schema: z4Mini.catchall(z4Mini.object({}), OBJECT_MINI),
        path: ["private", "name"],
        expected: "*.name",
      },
      {
        schema: z4.record(z4.symbol(), OBJECT_V4),
        path: [{ key: Symbol("private") }, "name"],
        expected: "*.name",
      },
      { schema: OBJECT_V4, path: [Symbol("name")], expected: "*" },
      { schema: z4.record(z4.string(), z4.number()), path: ["patient@example.com"], expected: "*" },
      {
        schema: z4.record(z4.string(), OBJECT_V4),
        path: ["patient@example.com", "name"],
        expected: "*.name",
      },
      {
        schema: z4.object({}).catchall(OBJECT_V4),
        path: ["patient@example.com", "name"],
        expected: "*.name",
      },
      { schema: z4.union([z4.strictObject({}), OBJECT_V4]), path: ["name"], expected: "name" },
      {
        schema: z4.intersection(z4.record(z4.string(), OBJECT_V4), z4.object({ entry: OBJECT_V4 })),
        path: ["entry", "name"],
        expected: "*.name",
      },
      {
        schema: z4.union([z4.object({}).catchall(OBJECT_V4), z4.object({ entry: OBJECT_V4 })]),
        path: ["entry", "name"],
        expected: "*.name",
      },
      { schema: z4.looseObject({}), path: ["patient@example.com", "name"], expected: "*.*" },
      { schema: OBJECT_V4, path: ["unknown", "name"], expected: "*.*" },
      { schema: z4.array(OBJECT_V4), path: [0, "name"], expected: "0.name" },
      { schema: z4.tuple([OBJECT_V4]), path: [0, "name"], expected: "0.name" },
      { schema: z4.tuple([OBJECT_V4], OBJECT_V4), path: [1, "name"], expected: "1.name" },
      { schema: z4.map(OBJECT_V4, z4.string()), path: [0, "key", "name"], expected: "*.*.name" },
      { schema: z4.map(z4.string(), OBJECT_V4), path: [0, "value", "name"], expected: "*.*.name" },
      { schema: z4.map(z4.number(), OBJECT_V4), path: [123456, "name"], expected: "*.name" },
      { schema: z4.set(OBJECT_V4), path: [0, "name"], expected: "*.name" },
      {
        schema: z4.lazy(() => {
          throw new Error("boom");
        }),
        path: ["name"],
        expected: "*",
      },
    ])("sanitizes v4 $expected", ({ schema, path, expected }) => {
      expect(sanitizeIssue({ message: "private", path }, schema)).toEqual({ path: expected });
    });

    it.each([
      {
        schema: z4
          .map(z4.number(), OBJECT_V4)
          .transform((entries) => [...entries.values()])
          .pipe(z4.array(OBJECT_V4)),
        input: new Map([[123456, { name: 1 }]]),
        expected: "*.name",
      },
      {
        schema: z4.map(z4.string(), OBJECT_V4),
        input: new Map([["private", { name: 1 }]]),
        expected: "*.name",
      },
      { schema: z4Mini.set(OBJECT_MINI), input: new Set([{ name: 1 }]), expected: "name" },
      { schema: z4.set(z4.array(OBJECT_V4)), input: new Set([[{ name: 1 }]]), expected: "0.name" },
      {
        schema: z4.set(z4.tuple([OBJECT_V4])),
        input: new Set([[{ name: 1 }]]),
        expected: "0.name",
      },
      {
        schema: z4.set(z4.map(z4.number(), OBJECT_V4)),
        input: new Set([new Map([[123456, { name: 1 }]])]),
        expected: "*.name",
      },
      {
        schema: z4.map(
          z4.number(),
          z4.object({ value: z4.record(z4.string(), z4.string()), name: z4.number() }),
        ),
        input: new Map([[12, { value: { name: 12 }, name: 2 }]]),
        expected: "*.value.*",
      },
    ])(
      "preserves the field in a parsed v4 collection issue at $expected",
      ({ schema, input, expected }) => {
        const result = schema.safeParse(input);
        if (result.success) {
          throw new Error("Expected invalid collection element");
        }
        expect(result.error.issues.map((issue) => sanitizeIssue(issue, schema))).toEqual([
          { path: expected, code: "invalid_type" },
        ]);
      },
    );

    it("recognizes foreign v4 definitions only from the Zod vendor", () => {
      const _zod = { ...foreignInternals, def: { type: "object", shape: { name: z4.string() } } };
      const issue = { message: "private", path: ["name"] };
      expect(sanitizeIssue(issue, { ...FOREIGN_ZOD, _zod })).toEqual({ path: "name" });
      expect(sanitizeIssue(issue, { "~standard": { vendor: "other" }, _zod })).toEqual({
        path: "*",
      });
    });

    it.each([
      { type: "object", shape: [] },
      { type: "object", shape: { name: "invalid" } },
      { type: "object", shape: { name: { ...FOREIGN_ZOD, _zod: { def: { type: "unknown" } } } } },
      {
        type: "object",
        get shape(): never {
          throw new Error("private");
        },
      },
      { type: "lazy", getter: undefined },
      { type: "union", options: undefined },
      { type: "unknown" },
    ])("masks malformed v4 $type definitions", (def) => {
      const schema = { ...FOREIGN_ZOD, _zod: { ...foreignInternals, def } };
      expect(sanitizeIssue({ message: "private", path: ["name", "private"] }, schema)).toEqual({
        path: "*.*",
      });
    });

    it.each([
      { type: "array" },
      { type: "array", element: { ...FOREIGN_ZOD, _zod: { def: {} } } },
      {
        type: "array",
        element: { ...FOREIGN_ZOD, _zod: { ...foreignInternals, def: { type: "unsupported" } } },
      },
      { type: "tuple", items: [undefined] },
      { type: "tuple", items: [], rest: "invalid" },
    ])("masks indices in a malformed v4 $type", (def) => {
      const schema = { ...FOREIGN_ZOD, _zod: { ...foreignInternals, def } };
      expect(sanitizeIssue({ message: "private", path: [0, "name"] }, schema)).toEqual({
        path: "*.*",
      });
    });

    it("masks excess indices when a v4 tuple has no matching schema", () => {
      const schema = {
        ...FOREIGN_ZOD,
        _zod: { ...foreignInternals, def: { type: "tuple", items: [undefined] } },
      };
      expect(sanitizeIssue({ message: "private", path: [123456] }, schema)).toEqual({ path: "*" });
    });

    it("retains genuine Zod unknown fields", () => {
      const schema = z4.object({ name: z4.unknown() });
      expect(sanitizeIssue({ message: "private", path: ["name"] }, schema)).toEqual({
        path: "name",
      });
    });

    it("redacts a declared symbol without exposing its description", () => {
      const field = Symbol("private");
      const schema = z4.object({ [field]: OBJECT_V4 });
      expect(sanitizeIssue({ message: "private", path: [field, "name"] }, schema)).toEqual({
        path: "*.name",
      });
    });

    it("stops on a same-segment v4 cycle and visits the other option", () => {
      const schema: z4.ZodType = z4.lazy(() => z4.union([schema, OBJECT_V4]));
      expect(sanitizeIssue({ message: "private", path: ["name"] }, schema)).toEqual({
        path: "name",
      });
    });

    it("shares the work budget across v4 path segments", () => {
      const node: z4.ZodType = z4.lazy(() => z4.object({ next: node }));
      const path = Array.from({ length: 400 }, () => "next");
      const result = sanitizeIssue({ message: "private", path }, node);
      expect(result.path.split(".").slice(340, 344)).toEqual(["next", "*", "*", "*"]);
    });

    it("terminates recursive v4 unions and retains reachable keys", () => {
      const node: z4.ZodType = z4.lazy(() =>
        z4.discriminatedUnion("type", [
          z4.object({ type: z4.literal("worker"), next: node.optional(), name: z4.string() }),
          z4.object({ type: z4.literal("workplace"), next: node.optional(), name: z4.string() }),
        ]),
      );
      const path = [...Array.from({ length: 40 }, () => "next"), "name", "private"];
      expect(sanitizeIssue({ message: "private", path }, node)).toEqual({
        path: `${"next.".repeat(40)}name.*`,
      });
    });
  });
});

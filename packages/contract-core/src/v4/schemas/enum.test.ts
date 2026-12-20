import { expectTypeOf } from "vitest";
import { z } from "zod/v4";

import {
  ENUM_FALLBACK,
  enumWithFallback,
  optionalEnum,
  optionalEnumWithFallback,
  requiredEnum,
  requiredEnumWithFallback,
} from "../index";

describe("v4 enums", () => {
  const states = z.enum(["OPEN", "CLOSED"]);
  type State = "OPEN" | "CLOSED";
  type Response = State | "UNRECOGNIZED_";

  it("preserves literal types and rejects unknown values without fallback", () => {
    const required = requiredEnum(["OPEN", "CLOSED"]);
    const optional = optionalEnum(states.options);
    expectTypeOf<z.input<typeof required>>().toEqualTypeOf<State>();
    expectTypeOf<z.output<typeof optional>>().toEqualTypeOf<State | undefined>();
    expect(required.parse("CLOSED")).toBe("CLOSED");
    expect(required.safeParse(undefined).success).toBe(false);
    expect(optional.parse(undefined)).toBeUndefined();
    expect(optional.safeParse("NEW").success).toBe(false);
    expect(required.safeParse("NEW").success).toBe(false);
  });

  it("accepts ZodEnum.options and distinguishes missing from unrecognized values", () => {
    const schema = requiredEnumWithFallback(states.options);
    expectTypeOf<z.input<typeof schema>>().toEqualTypeOf<Response>();
    expectTypeOf<z.output<typeof schema>>().toEqualTypeOf<Response>();
    expect(schema.parse("OPEN")).toBe("OPEN");
    expect(schema.safeParse(undefined).success).toBe(false);
    for (const value of ["FUTURE", 0, null, {}, ENUM_FALLBACK]) {
      expect(schema.parse(value)).toBe("UNRECOGNIZED_");
    }
  });

  it("keeps fallback fields optional in object inputs and outputs", () => {
    const schema = z.object({ x: optionalEnumWithFallback(states.options) });
    type Document = { x?: Response | undefined };
    expectTypeOf<z.input<typeof schema>>().toEqualTypeOf<Document>();
    expectTypeOf<z.output<typeof schema>>().toEqualTypeOf<Document>();
    expect(schema.parse({})).toStrictEqual({});
    expect(schema.parse({ x: undefined })).toStrictEqual({ x: undefined });
    expect(schema.parse({ x: "NEW" })).toStrictEqual({ x: "UNRECOGNIZED_" });
    expect(schema.parse({ x: "CLOSED" })).toStrictEqual({ x: "CLOSED" });
  });

  it("rejects empty options and reserved values when building a schema", () => {
    const empty: State[] = [];
    expect(() => requiredEnum(empty)).toThrow("must not be empty");
    expect(() => enumWithFallback([ENUM_FALLBACK])).toThrow("must not include");
    // @ts-expect-error An empty literal has no recognized values.
    expect(() => requiredEnumWithFallback([])).toThrow("must not be empty");
    const widened: string[] = ["OPEN"];
    // @ts-expect-error Widening to string loses the literal union.
    expect(requiredEnum(widened).parse("OPEN")).toBe("OPEN");
  });
});

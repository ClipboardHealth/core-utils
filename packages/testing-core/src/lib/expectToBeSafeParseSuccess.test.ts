import { z as v3 } from "zod/v3";
import { z } from "zod/v4";
import * as mini from "zod/v4-mini";

import { expectToBeSafeParseSuccess } from "./expectToBeSafeParseSuccess";

describe(expectToBeSafeParseSuccess, () => {
  it("accepts explicit v3 input and output types", () => {
    const result = v3.string().transform(Number).safeParse("42");

    expectToBeSafeParseSuccess<string, number>(result);

    expectTypeOf(result.data).toBeNumber();
    expect(result.data).toBe(42);
  });

  it.each([
    { name: "v3", schema: v3.string().transform(Number) },
    { name: "v4", schema: z.string().transform(Number) },
    { name: "Mini", schema: mini.pipe(mini.string(), mini.transform(Number)) },
  ])("narrows $name results to the transformed output", ({ schema }) => {
    const result = schema.safeParse("42");

    expectToBeSafeParseSuccess(result);

    expectTypeOf(result.data).toBeNumber();
    expect(result.data).toBe(42);
  });

  it.each([v3.string(), z.string(), mini.string()])("rejects failed parses", (schema) => {
    expect(() => {
      expectToBeSafeParseSuccess(schema.safeParse(123));
    }).toThrow("Expected SafeParseSuccess, got SafeParseError");
  });

  it("rejects missing results", () => {
    expect(() => {
      // @ts-expect-error Untyped callers can pass a missing result.
      expectToBeSafeParseSuccess(undefined);
    }).toThrow("Expected value to be defined");
  });
});

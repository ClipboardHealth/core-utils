import { z as v3 } from "zod/v3";
import { z } from "zod/v4";
import * as mini from "zod/v4-mini";

import { expectToBeSafeParseError } from "./expectToBeSafeParseError";

describe(expectToBeSafeParseError, () => {
  it("preserves the v3 error and accepts explicit input and output types", () => {
    const result = v3.string().transform(Number).safeParse(123);

    expectToBeSafeParseError<string, number>(result);

    expectTypeOf(result.error).toEqualTypeOf<v3.ZodError<string>>();
    expect(result.error.errors[0]?.code).toBe("invalid_type");
  });

  it("preserves the classic v4 error", () => {
    const result = z.string().transform(Number).safeParse(123);

    expectToBeSafeParseError(result);

    expectTypeOf(result.error).toEqualTypeOf<z.ZodError<number>>();
    expect(result.error.flatten().formErrors).toHaveLength(1);
  });

  it("preserves the Mini core error", () => {
    const result = mini.safeParse(mini.string(), 123);

    expectToBeSafeParseError(result);

    expectTypeOf(result.error).toEqualTypeOf<mini.core.$ZodError<string>>();
    expect(result.error.issues[0]?.code).toBe("invalid_type");
  });

  it.each([v3.string(), z.string(), mini.string()])("rejects successful parses", (schema) => {
    expect(() => {
      expectToBeSafeParseError(schema.safeParse("valid"));
    }).toThrow("Expected SafeParseError, got SafeParseSuccess");
  });

  it("rejects missing results", () => {
    expect(() => {
      // @ts-expect-error Untyped callers can pass a missing result.
      expectToBeSafeParseError(undefined);
    }).toThrow("Expected value to be defined");
  });
});

import { ok } from "node:assert/strict";

import { isZodErrorLike, type ZodErrorLike } from "./isZodErrorLike";
import { ServiceError } from "./serviceError";

describe(isZodErrorLike, () => {
  it.each(["ZodError", "$ZodError"])("accepts %s without a shared prototype", (name) => {
    const value: unknown = {
      name,
      issues: [{ message: "Invalid key", path: ["items", 0, Symbol("key")] }],
    };

    ok(isZodErrorLike(value));
    expectTypeOf(value).toEqualTypeOf<ZodErrorLike>();
    const error = ServiceError.fromZodError(value);

    expect(error.cause).toBe(value);
    expect(error.issues[0]?.path).toStrictEqual(["items", 0, "Symbol(key)"]);
    expect(error.toJsonApi()).toStrictEqual({
      errors: [
        {
          id: error.id,
          status: "400",
          code: "badRequest",
          title: "Invalid or malformed request",
          detail: "Invalid key",
          source: { pointer: "/items/0/Symbol(key)" },
        },
      ],
    });
  });

  it.each([
    undefined,
    null,
    "ZodError",
    42,
    new Error("ZodError"),
    { name: "ZodError" },
    { name: "ZodError", issues: {} },
    { issues: [] },
    { name: "Error", issues: [{ message: "Invalid", path: [] }] },
  ])("rejects a value without a Zod error name and issues array: %j", (value) => {
    expect(isZodErrorLike(value)).toBe(false);
  });

  it.each([
    null,
    "issue",
    { path: [] },
    { message: 42, path: [] },
    { message: "Invalid" },
    { message: "Invalid", path: "items" },
    { message: "Invalid", path: [0, {}] },
    { message: "Invalid", path: [false] },
    { message: "Invalid", path: [null] },
  ])("rejects an invalid issue anywhere in the array: %j", (issue) => {
    expect(
      isZodErrorLike({ name: "$ZodError", issues: [{ message: "Valid", path: [] }, issue] }),
    ).toBe(false);
  });
});

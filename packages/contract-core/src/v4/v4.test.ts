import { expectTypeOf } from "vitest";
import { z } from "zod/v4";
import { z as mini } from "zod/v4-mini";

import {
  customError as rootCustomError,
  dateTimeSchema as rootDateTimeSchema,
  getCustomErrorResponse as readRootResponse,
} from "../index";
import {
  apiError,
  apiErrors,
  apiErrorSource,
  apiErrorsWith,
  type ApiError,
  booleanString,
  type BooleanString,
  commaSeparatedArray,
  currencyCode,
  customError,
  type CustomErrorBodySchema,
  type CustomErrorDeclaration,
  type CustomErrorDocument,
  type CustomErrorResponse,
  dateTimeSchema,
  getCustomErrorBodySchema,
  getCustomErrorResponse,
  money,
  nonEmptyString,
  objectId,
  toBoolean,
  uuid,
} from "./index";

describe("contract-core/v4 primitives", () => {
  it("accepts only literal boolean query strings", () => {
    expectTypeOf<BooleanString>().toEqualTypeOf<"true" | "false">();
    expect(toBoolean(booleanString.parse("true"))).toBe(true);
    expect(toBoolean(booleanString.parse("false"))).toBe(false);
    expect(booleanString.safeParse("1").success).toBe(false);
    expect(booleanString.safeParse(false).success).toBe(false);
  });

  it("composes classic primitives in mini objects", () => {
    const schema = mini.object({ id: uuid, name: nonEmptyString });
    const record = { id: "ffffffff-ffff-ffff-ffff-ffffffffffff", name: "night" };
    expect(schema.parse(record)).toStrictEqual(record);
    expect(schema.safeParse({ ...record, name: "" }).success).toBe(false);
    expect(schema.safeParse({ ...record, id: "bad" }).success).toBe(false);
  });

  it("keeps object ID inputs typed as strings while coercing at runtime", () => {
    expectTypeOf<z.input<typeof objectId>>().toEqualTypeOf<string>();
    const id = "507F1f77bcf86cd799439011";
    expect(objectId.parse({ toString: () => id })).toBe(id);
    expect(objectId.safeParse("x".repeat(24)).success).toBe(false);
    expect(objectId.safeParse(id.slice(1)).success).toBe(false);
  });

  it("accepts only safe integer amounts in USD", () => {
    expect(currencyCode.safeParse("EUR").success).toBe(false);
    const amount = { amountInMinorUnits: -125, currencyCode: "USD" };
    expect(money.parse(amount)).toStrictEqual(amount);
    for (const amountInMinorUnits of [0.5, Number.MAX_SAFE_INTEGER + 1]) {
      expect(money.safeParse({ ...amount, amountInMinorUnits }).success).toBe(false);
    }
  });
});

describe("wire formats", () => {
  const marker = Symbol.for("@clipboard-health/contract-core/wire/v1");

  it("normalizes dates and offset timestamps, retaining the marker across clones", () => {
    const schema = dateTimeSchema()
      .refine((date) => date.getUTCFullYear() === 2026)
      .check(z.refine(() => true))
      .describe("start");
    expectTypeOf<z.input<typeof schema>>().toEqualTypeOf<string | Date>();
    expectTypeOf<z.output<typeof schema>>().toEqualTypeOf<Date>();
    expect(Reflect.get(schema._zod.def, marker)).toBe("date-time");
    const instant = new Date("2026-12-10T10:00:00Z");
    expect(schema.parse("2026-12-10T11:00:00+01:00")).toStrictEqual(instant);
    expect(schema.parse(instant)).toStrictEqual(instant);
    for (const input of ["2026-12-10", "2026-12-10T10:00:00", 0, new Date("invalid")]) {
      expect(schema.safeParse(input).success).toBe(false);
    }
  });

  it.each([
    "2026-12-10T11:00:00+0100",
    "2026-12-10T11:00:00+01:00",
    "2026-12-10T06:30:00-0330",
    "2026-12-10T06:30:00-03:30",
  ])("accepts the same UTC offset as the root for %s", (input) => {
    const expected = new Date("2026-12-10T10:00:00Z");
    expect(rootDateTimeSchema().parse(input)).toStrictEqual(expected);
    expect(dateTimeSchema().parse(input)).toStrictEqual(expected);
  });

  it.each(["2026-12-10T10:00Z", "2026-12-10T11:00+01:00", "2026-12-10T11:00+0100"])(
    "accepts minute precision for %s",
    (input) => {
      expect(dateTimeSchema().parse(input)).toStrictEqual(new Date("2026-12-10T10:00:00Z"));
    },
  );

  it("preserves the legacy Invalid Date result for an out-of-range offset", () => {
    expect(dateTimeSchema().parse("2026-12-10T11:00:00+99:88").valueOf()).toBeNaN();
  });

  it("transforms each item exactly once for both query strings and arrays", () => {
    const schema = commaSeparatedArray(z.string().transform((value) => value.length))
      .refine((items) => items.length > 0)
      .describe("lengths");
    expectTypeOf<z.input<typeof schema>>().toEqualTypeOf<string | string[]>();
    expectTypeOf<z.output<typeof schema>>().toEqualTypeOf<number[]>();
    expect(Reflect.get(schema._zod.def, marker)).toBe("comma-separated-array");
    expect(schema.parse("a,bb")).toStrictEqual([1, 2]);
    expect(schema.parse(["a", "bb"])).toStrictEqual([1, 2]);
    expect(schema.safeParse([1]).success).toBe(false);
  });

  it("retains the mini item's array input type", () => {
    const schema = commaSeparatedArray(mini.number());
    expectTypeOf<z.input<typeof schema>>().toEqualTypeOf<string | number[]>();
    expect(schema.parse([1, 2])).toStrictEqual([1, 2]);
  });
});

describe("JSON:API errors", () => {
  const error = { id: "1", code: "INVALID", status: "400" } satisfies ApiError;

  it("strips undeclared fields and enforces document bounds", () => {
    expect(apiError.parse({ ...error, source: {} })).toStrictEqual(error);
    expect(apiError.safeParse({ ...error, code: "" }).success).toBe(false);
    expect(apiErrors.parse({ errors: [] })).toStrictEqual({ errors: [] });
    expect(apiErrors.safeParse({ errors: Array.from({ length: 101 }, () => error) }).success).toBe(
      false,
    );
  });

  it("extends classic errors with typed source information", () => {
    const schema = apiErrorsWith(apiError.extend({ source: apiErrorSource }));
    const source = { pointer: "/data", parameter: "filter", header: "accept" };
    const document = { errors: [{ ...error, source }] };
    expect(schema.parse(document)).toStrictEqual(document);
    expect(schema.safeParse({ errors: [error] }).success).toBe(false);
  });

  it("accepts mini children and returns a chainable classic object", () => {
    const child = mini.object({ ...apiError.shape, code: mini.literal("INVALID") });
    const schema = apiErrorsWith(child).extend({ count: z.number() });
    expectTypeOf<z.output<typeof schema>["errors"][number]["code"]>().toEqualTypeOf<"INVALID">();
    expect(schema.parse({ errors: [error], count: 1 })).toStrictEqual({
      errors: [error],
      count: 1,
    });
    expect(
      schema.safeParse({ errors: Array.from({ length: 101 }, () => error), count: 101 }).success,
    ).toBe(false);
  });

  it("shares the root Standard Schema protocol and preserves the original document", async () => {
    expect(customError).toBe(rootCustomError);
    const declaration = customError({ status: 400, body: apiErrors });
    expectTypeOf(declaration).toEqualTypeOf<CustomErrorDeclaration<typeof apiErrors>>();
    const { data } = declaration;
    expectTypeOf(data).toEqualTypeOf<CustomErrorBodySchema<typeof apiErrors>>();
    expect(getCustomErrorBodySchema({ schema: data })).toBe(apiErrors);
    const document = { body: { errors: [error], extra: true }, headers: { "retry-after": "5" } };
    const result = await data["~standard"].validate(document);
    expect(result.issues).toBeUndefined();
    if (!result.issues) {
      expectTypeOf(result.value).toEqualTypeOf<CustomErrorResponse>();
      const response = getCustomErrorResponse({ data: result.value });
      expectTypeOf(response).toEqualTypeOf<CustomErrorDocument | undefined>();
      expect(response).toStrictEqual(document);
      expect(readRootResponse({ data: result.value })).toStrictEqual(document);
    }
  });
});

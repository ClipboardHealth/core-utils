import { expectTypeOf } from "vitest";
import { z } from "zod/v4";

import { discriminatedUnionWithFallback, ENUM_FALLBACK } from "../index";

describe("v4 discriminatedUnionWithFallback", () => {
  const email = z
    .strictObject({
      channel: z.literal("EMAIL"),
      address: z.string().transform((value) => value.length),
    })
    .refine(({ address }) => address > 2, "Address too short");
  const sms = z.object({ channel: z.literal("SMS"), phone: z.string() });
  const schema = discriminatedUnionWithFallback("channel", [email, sms]);

  it("preserves narrow variant inputs and transformed outputs", () => {
    type Fallback = { channel: "UNRECOGNIZED_" };
    expectTypeOf<z.input<typeof schema>>().toEqualTypeOf<
      z.input<typeof email> | z.input<typeof sms> | Fallback
    >();
    expectTypeOf<z.output<typeof schema>>().toEqualTypeOf<
      z.output<typeof email> | z.output<typeof sms> | Fallback
    >();
    expect(schema.parse({ channel: "EMAIL", address: "a@b", extra: 1 })).toStrictEqual({
      channel: "EMAIL",
      address: 3,
    });
    expect(schema.parse({ channel: "SMS", phone: "123" })).toStrictEqual({
      channel: "SMS",
      phone: "123",
    });
  });

  it("preserves object refinements when stripping strict variants", () => {
    expect(() => schema.parse({ channel: "EMAIL", address: "ab" })).toThrow("Address too short");
  });

  it("collapses only unknown string variants", () => {
    expect(schema.parse({ channel: "PUSH", token: "ignored" })).toStrictEqual({
      channel: ENUM_FALLBACK,
    });
    for (const input of [
      {},
      { channel: 1 },
      { channel: "SMS" },
      { channel: "EMAIL", address: 42 },
      "PUSH",
    ]) {
      expect(schema.safeParse(input).success).toBe(false);
    }
  });

  it("recognizes every string in a multi-value literal", () => {
    const messages = discriminatedUnionWithFallback("channel", [
      z.object({ channel: z.literal(["SMS", "EMAIL"]), text: z.string() }),
    ]);
    expect(messages.safeParse({ channel: "EMAIL" }).success).toBe(false);
    expect(messages.parse({ channel: "SMS", text: "hi" })).toStrictEqual({
      channel: "SMS",
      text: "hi",
    });
  });

  it("rejects duplicate, reserved, and invalid discriminators at construction", () => {
    expect(() => discriminatedUnionWithFallback("channel", [email, email])).toThrow(
      "duplicate value EMAIL",
    );
    const reserved = z.object({ channel: z.literal(ENUM_FALLBACK) });
    expect(() => discriminatedUnionWithFallback("channel", [reserved])).toThrow("must not include");
    expect(() =>
      // @ts-expect-error Runtime guard for JavaScript callers without a literal.
      discriminatedUnionWithFallback("channel", [z.object({ channel: z.string() })]),
    ).toThrow("must declare a literal");
    expect(() =>
      // @ts-expect-error Runtime guard for JavaScript callers using a numeric literal.
      discriminatedUnionWithFallback("channel", [z.object({ channel: z.literal(1) })]),
    ).toThrow("must use a string");
  });
});

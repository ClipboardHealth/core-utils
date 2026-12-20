import { z } from "zod/v3";
import { z as v4 } from "zod/v4";
import { $ZodString } from "zod/v4/core";
import * as mini from "zod/v4-mini";

import { buildContractFixture, createContractFixtureBuilder } from "./contractFixtures";

const responseSchema = z.object({
  createdAt: z.string().transform((value) => new Date(value)),
  data: z.object({ id: z.string().min(1), count: z.number() }),
});

describe("contract fixtures", () => {
  it("builds one-shot fixtures from schema input to schema output", () => {
    const actual = buildContractFixture({
      schema: responseSchema,
      fixture: {
        createdAt: "2026-08-13T12:00:00.000Z",
        data: { id: "fixture-id", count: 1 },
      },
    });

    expect(actual).toEqual({
      createdAt: new Date("2026-08-13T12:00:00.000Z"),
      data: { id: "fixture-id", count: 1 },
    });
  });

  it("builds reusable fixture families with shallow overrides", () => {
    const buildResponse = createContractFixtureBuilder({
      schema: responseSchema,
      defaults: {
        createdAt: "2026-08-13T12:00:00.000Z",
        data: { id: "default-id", count: 1 },
      },
    });

    expect(buildResponse({ data: { id: "override-id", count: 2 } })).toEqual({
      createdAt: new Date("2026-08-13T12:00:00.000Z"),
      data: { id: "override-id", count: 2 },
    });
  });

  it("throws a ZodError when a fixture drifts", () => {
    expect(() =>
      buildContractFixture({
        schema: responseSchema,
        fixture: {
          createdAt: "2026-08-13T12:00:00.000Z",
          data: {
            id: "fixture-id",
            // @ts-expect-error Deliberately prove runtime parsing rejects untyped drift.
            count: "not-a-number",
          },
        },
      }),
    ).toThrow(z.ZodError);
  });
});

describe.each([
  {
    name: "v3",
    schema: z.object({
      id: z.string().min(1, "Missing id").transform(Number),
      count: z.number().default(1),
    }),
  },
  {
    name: "v4",
    schema: v4.object({
      id: v4.string().min(1, "Missing id").transform(Number),
      count: v4.number().default(1),
    }),
  },
  {
    name: "Mini",
    schema: mini.object({
      id: mini.pipe(mini.string().check(mini.minLength(1, "Missing id")), mini.transform(Number)),
      count: mini._default(mini.number(), 1),
    }),
  },
])("$name contract fixtures", ({ schema }) => {
  it("infers defaulted and transformed fields from the schema", () => {
    const fixture = buildContractFixture({ schema, fixture: { id: "42" } });

    expectTypeOf(fixture).toEqualTypeOf<{ id: number; count: number }>();
    expect(fixture).toEqual({ id: 42, count: 1 });
  });

  it("accepts overrides in input form, including fields omitted from defaults", () => {
    const build = createContractFixtureBuilder({ schema, defaults: { id: "42" } });

    expectTypeOf(build).returns.toEqualTypeOf<{ id: number; count: number }>();
    expectTypeOf(build)
      .parameter(0)
      .toEqualTypeOf<{ id?: string; count?: number | undefined } | undefined>();
    expect(build({ id: "7", count: 2 })).toEqual({ id: 7, count: 2 });
    expect(build()).toEqual({ id: 42, count: 1 });
  });

  it("throws the schema's validation message synchronously", () => {
    const build = createContractFixtureBuilder({ schema, defaults: { id: "42" } });

    expect(() => buildContractFixture({ schema, fixture: { id: "" } })).toThrow("Missing id");
    expect(() => build({ id: "" })).toThrow("Missing id");
  });
});

it("parses a core schema without instance methods", () => {
  const schema = new $ZodString({ type: "string" });

  expect(buildContractFixture({ schema, fixture: "valid" })).toBe("valid");
});

it("rejects a missing schema before inspecting its properties", () => {
  // @ts-expect-error Untyped callers can pass a missing schema.
  expect(() => buildContractFixture({ schema: null, fixture: {} })).toThrow(
    "Expected a Zod schema",
  );
});

it("accepts explicit v3 fixture input and output types", () => {
  const schema = z.object({ id: z.string().transform(Number) });
  const defaults = { id: "42" };
  const build = createContractFixtureBuilder<{ id: string }, { id: number }>({ schema, defaults });

  expect(build()).toEqual({ id: 42 });
  expect(
    buildContractFixture<string, number>({ schema: z.string().transform(Number), fixture: "7" }),
  ).toBe(7);
});

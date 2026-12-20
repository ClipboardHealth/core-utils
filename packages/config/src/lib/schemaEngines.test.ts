import { ERROR_CODES, ServiceError } from "@clipboard-health/util-ts";
import { z as v3 } from "zod/v3";
import { z } from "zod/v4";
import * as mini from "zod/v4-mini";

import { createConfig } from "./createConfig";
import type { ConfigParams, ConfigValueForType } from "./types";

const environment = { allowed: ["local", "production"], current: "local" } as const;
const modes = ["read", "write"] as const;

const engines = [
  {
    name: "v3",
    schema: v3.object({
      database: v3.object({ hosts: v3.array(v3.string()), mode: v3.enum(modes) }),
      replicas: v3.array(v3.array(v3.string())),
      retries: v3.coerce.number().default(3).transform(String),
    }),
    wrapped: v3.object({ hosts: v3.array(v3.string()).optional() }),
  },
  {
    name: "classic",
    schema: z.object({
      database: z.object({ hosts: z.array(z.string()), mode: z.enum(modes) }),
      replicas: z.array(z.array(z.string())),
      retries: z.coerce.number().default(3).transform(String),
    }),
    wrapped: z.object({ hosts: z.array(z.string()).optional() }),
  },
  {
    name: "mini",
    schema: mini.object({
      database: mini.object({ hosts: mini.array(mini.string()), mode: mini.enum(modes) }),
      replicas: mini.array(mini.array(mini.string())),
      retries: mini.pipe(mini._default(mini.coerce.number(), 3), mini.transform(String)),
    }),
    wrapped: mini.object({ hosts: mini.optional(mini.array(mini.string())) }),
  },
];

describe.each(engines)("$name config schemas", ({ schema, wrapped }) => {
  const config = {
    database: {
      hosts: {
        defaultValue: ["local"],
        description: "Database hosts",
        overrides: { local: ["dev"] },
      },
      mode: { defaultValue: "read", description: "Access mode", overrides: { local: "write" } },
    },
    replicas: { defaultValue: [["local"]], description: "Replica groups" },
    retries: { defaultValue: "02", description: "Retry count" },
  } satisfies ConfigValueForType<typeof schema, typeof environment.allowed>;

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("infers the parsed output and validates JSON overrides before freezing", () => {
    vi.stubEnv("DATABASE_HOSTS", '["primary","replica"]');
    vi.stubEnv("REPLICAS", '[["a","b"],["c"]]');

    const params: ConfigParams<typeof schema, typeof environment.allowed> = {
      config,
      environment,
      schema,
    };
    const result = createConfig(params);

    expectTypeOf(result.database.hosts).toEqualTypeOf<string[]>();
    expectTypeOf(result.database.mode).toEqualTypeOf<"read" | "write">();
    expectTypeOf(result.retries).toEqualTypeOf<string>();
    expect(result).toEqual({
      database: { hosts: ["primary", "replica"], mode: "write" },
      replicas: [["a", "b"], ["c"]],
      retries: "2",
    });
    expect(Object.isFrozen(result.database.hosts)).toBe(true);
  });

  it("applies schema defaults when no value reaches the parser", () => {
    const params = {
      config: { database: config.database, replicas: config.replicas },
      environment,
      schema,
    };
    // @ts-expect-error Exercise a JavaScript caller that omits a defaulted output field.
    expect(createConfig(params)).toMatchObject({ retries: "3" });
  });

  it.each([
    { key: "DATABASE_HOSTS", value: '["primary",42]', path: ["database", "hosts", 1] },
    { key: "DATABASE_HOSTS", value: "not JSON", path: ["database", "hosts"] },
    { key: "REPLICAS", value: '[["a",42]]', path: ["replicas", 0, 1] },
    { key: "DATABASE_MODE", value: "other", path: ["database", "mode"] },
  ])("reports $key=$value as a bad request with its issue path", ({ key, value, path }) => {
    vi.stubEnv(key, value);

    const build = () => createConfig({ config, environment, schema });

    expect(build).toThrow(ServiceError);
    expect(build).toThrow(
      expect.objectContaining({
        cause: expect.objectContaining({ issues: [expect.objectContaining({ path })] }),
        issues: [
          expect.objectContaining({
            code: ERROR_CODES.badRequest,
            message: expect.any(String),
            path,
          }),
        ],
        status: 400,
      }),
    );
  });

  it("allows an optional array to be omitted", () => {
    expect(createConfig({ config: {}, environment, schema: wrapped })).toEqual({});
  });

  it("leaves wrapped arrays as strings for schema validation", () => {
    vi.stubEnv("HOSTS", '["primary"]');

    expect(() =>
      createConfig({
        config: { hosts: { defaultValue: [], description: "Database hosts" } },
        environment,
        schema: wrapped,
      }),
    ).toThrow(ServiceError);
  });
});

describe("invalid schema inputs", () => {
  it.each([
    undefined,
    42,
    {},
    { safeParse: () => ({ success: true, data: {} }) },
    { _def: {}, safeParse: () => ({ success: true, data: {} }) },
    { _zod: null },
    {
      _zod: { def: { type: "object", shape: {} } },
      safeParse: () => ({ success: true, data: {} }),
    },
  ])("rejects an unrecognized schema %j", (schema) => {
    expect(() =>
      createConfig({
        config: {},
        environment,
        // @ts-expect-error Invalid schemas from JavaScript callers must fail closed.
        schema,
      }),
    ).toThrow("Expected a Zod schema");
  });
});

it("preserves explicit output types through generic config wrappers", () => {
  const params: ConfigParams<{ accessMode: "read" | "write" }, typeof environment.allowed> = {
    config: { accessMode: { defaultValue: "read", description: "Database mode" } },
    environment,
    schema: mini.object({ accessMode: mini.enum(modes) }),
  };

  function fromParams<T extends Record<string, unknown>, E extends readonly string[]>(
    options: ConfigParams<T, E>,
  ): Readonly<T> {
    return createConfig(options);
  }

  expectTypeOf(fromParams(params).accessMode).toEqualTypeOf<"read" | "write">();
});

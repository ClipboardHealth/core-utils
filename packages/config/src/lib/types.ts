import type { ZodType, ZodTypeDef } from "zod/v3";
import type { $ZodType, output } from "zod/v4/core";

export type ConfigSchema<T> = ZodType<T, ZodTypeDef, unknown> | $ZodType<T>;

type ConfigOutput<T> = T extends $ZodType ? output<T> : T extends ZodType ? T["_output"] : T;

/**
 * Represents a single configuration value with metadata.
 */
export interface ConfigValue<SchemaT, EnvironmentT extends readonly string[]> {
  /** Default value used when no override or environment variable is present */
  defaultValue: SchemaT;

  /** Human-readable description of the configuration value */
  description: string;

  /**
   * Optional environment-specific overrides.
   * @example { development: "dev-host", production: "prod-host" }
   */
  overrides?: Readonly<Partial<Record<EnvironmentT[number], SchemaT>>>;
}

/**
 * Maps configuration schema to configuration values with metadata.
 */
export type ConfigValueMap<SchemaT, EnvironmentT extends readonly string[]> = ConfigOutputMap<
  ConfigOutput<SchemaT>,
  EnvironmentT
>;

type ConfigOutputMap<T, EnvironmentT extends readonly string[]> = {
  [K in keyof T]: ConfigValueForType<T[K], EnvironmentT>;
};

export type ConfigValueForType<T, EnvironmentT extends readonly string[]> = ConfigValueForOutput<
  ConfigOutput<T>,
  EnvironmentT
>;

// The tuples stop the conditional from splitting a union, such as `boolean` or an optional string,
// into one type per member, where no override could change the default to another member.
type ConfigValueForOutput<T, EnvironmentT extends readonly string[]> = [T] extends [
  | bigint
  | boolean
  | Date
  | number
  | string
  | null
  | undefined
  | unknown[]
  | readonly [string, ...string[]],
]
  ? ConfigValue<T, EnvironmentT>
  : T extends Record<string, unknown>
    ? ConfigValueMap<T, EnvironmentT>
    : ConfigValue<T, EnvironmentT>;

/**
 * Parameters for creating a configuration instance.
 */
export interface ConfigParams<
  SchemaT extends Record<string, unknown> | ConfigSchema<Record<string, unknown>>,
  EnvironmentT extends readonly string[],
> {
  /**
   * Configuration values resolved in order of precedence. @see {@link createConfig}.
   */
  config: Readonly<ConfigValueMap<SchemaT, EnvironmentT>>;

  /**
   * The current environment and list of allowed environments.
   * @example { current: "development", allowed: ["development", "production"] as const }
   */
  environment: {
    allowed: EnvironmentT;
    current: EnvironmentT[number];
  };

  /**
   * Zod schema defining the configuration shape and validation rules.
   */
  schema: ConfigSchema<ConfigOutput<SchemaT>>;
}

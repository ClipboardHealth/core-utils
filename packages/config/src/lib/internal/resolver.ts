import { isDefined, isRecord } from "@clipboard-health/util-ts";
import decamelize from "decamelize";
import { z } from "zod/v3";

import type { ConfigSchema, ConfigValue, ConfigValueMap } from "../types";
import { getV4Definition } from "./getV4Definition";

interface ResolveParams<SchemaT extends Record<string, unknown>> {
  config: Readonly<ConfigValueMap<ConfigSchema<SchemaT>, readonly string[]>>;
  environment: string;
  path: readonly string[];
  schema: ConfigSchema<SchemaT>;
}

type ResolveConfigValueParams = {
  value: Readonly<ConfigValue<unknown, readonly string[]>>;
} & Pick<ResolveParams<Record<string, unknown>>, "environment" | "path" | "schema">;

export function resolve<SchemaT extends Record<string, unknown>>(
  params: Readonly<ResolveParams<SchemaT>>,
): Record<string, unknown> {
  const { config, path, ...rest } = params;

  return Object.fromEntries(
    Object.entries(config).map<[string, unknown]>(
      ([key, value]: [string, ConfigValueMap<ConfigSchema<SchemaT>, readonly string[]>]) => [
        key,
        isConfigValue(value)
          ? resolveConfigValue({ ...rest, path: [...path, key], value })
          : resolve({ ...rest, config: value, path: [...path, key] }),
      ],
    ),
  );
}

function isConfigValue(value: unknown): value is ConfigValue<unknown, readonly string[]> {
  return (
    typeof value === "object" &&
    isDefined(value) &&
    "description" in value &&
    "defaultValue" in value
  );
}

function resolveConfigValue(params: ResolveConfigValueParams): unknown {
  const { environment, path, schema, value } = params;

  const variable = process.env[decamelize(path.join("_")).toUpperCase()];
  if (isDefined(variable)) {
    return parseEnvironmentVariable(variable, getSchema(path, schema));
  }

  const override = value.overrides?.[environment];
  if (override !== undefined) {
    return override;
  }

  return value.defaultValue;
}

function parseEnvironmentVariable(value: string, schema: unknown): unknown {
  const def = getV4Definition(schema);
  if (
    schema instanceof z.ZodArray ||
    (def?.["type"] === "array" && getV4Definition(def["element"]))
  ) {
    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  }

  return value;
}

function getSchema(path: readonly string[], schema: unknown): unknown {
  return path.reduce<unknown>((result, key) => {
    if (result instanceof z.ZodObject) {
      return result.shape[key];
    }

    const def = getV4Definition(result);
    if (def?.["type"] === "object" && isRecord(def["shape"])) {
      return def["shape"][key];
    }

    return undefined;
  }, schema);
}

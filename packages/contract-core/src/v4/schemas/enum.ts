import { z } from "zod/v4";

type EnumValues = readonly string[];
type NarrowEnum<V extends EnumValues> = string extends V[number]
  ? never
  : [V[number]] extends [never]
    ? never
    : V;
export const ENUM_FALLBACK = "UNRECOGNIZED_" as const;
type EnumFallback = typeof ENUM_FALLBACK;

function toNonEmptyTuple<const T extends string>(values: readonly T[]): readonly [T, ...T[]] {
  const [first, ...rest] = values;
  if (first === undefined) {
    throw new Error("Enum values must not be empty.");
  }
  return [first, ...rest];
}

type FallbackSchema<V extends EnumValues> = z.ZodType<
  V[number] | EnumFallback,
  V[number] | EnumFallback
>;

export function enumWithFallback<const V extends EnumValues>(
  values: NarrowEnum<V>,
  options?: { optional?: false },
): FallbackSchema<V>;
export function enumWithFallback<const V extends EnumValues>(
  values: NarrowEnum<V>,
  options: { optional: true },
): z.ZodOptional<FallbackSchema<V>>;
export function enumWithFallback<const V extends EnumValues>(
  values: V,
  options: { optional?: boolean } = {},
) {
  const nonEmpty = toNonEmptyTuple<V[number]>(values);
  if (nonEmpty.includes(ENUM_FALLBACK)) {
    throw new Error(
      `Enum values must not include "${ENUM_FALLBACK}". It is appended automatically.`,
    );
  }

  const schema: FallbackSchema<V> = z.preprocess(
    (value: V[number] | EnumFallback) =>
      value === undefined || nonEmpty.includes(value) ? value : ENUM_FALLBACK,
    z.enum([...nonEmpty, ENUM_FALLBACK]),
  );
  return options.optional ? schema.optional() : schema;
}

export function requiredEnumWithFallback<const V extends EnumValues>(values: NarrowEnum<V>) {
  return enumWithFallback(values, { optional: false });
}

export function optionalEnumWithFallback<const V extends EnumValues>(values: NarrowEnum<V>) {
  return enumWithFallback(values, { optional: true });
}

export function requiredEnum<const V extends EnumValues>(values: NarrowEnum<V>) {
  return z.enum(toNonEmptyTuple<V[number]>(values));
}

export function optionalEnum<const V extends EnumValues>(values: NarrowEnum<V>) {
  return z.enum(toNonEmptyTuple<V[number]>(values)).optional();
}

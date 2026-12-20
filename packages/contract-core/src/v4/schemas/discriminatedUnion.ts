import { z } from "zod/v4";
import type { $ZodShape } from "zod/v4/core";

import { ENUM_FALLBACK } from "./enum";

type Variant<Key extends string> = z.ZodObject<$ZodShape & Record<Key, z.ZodLiteral<string>>>;
type Fallback<Key extends string> = Record<Key, typeof ENUM_FALLBACK>;

/**
 * For responses, collapse future string discriminators to the sentinel. Known variants
 * still run their object checks and strip extra fields, even on strict schemas.
 */
export function discriminatedUnionWithFallback<
  const Key extends string,
  const Schemas extends readonly [Variant<Key>, ...Variant<Key>[]],
>(
  discriminator: Key,
  variants: Schemas,
): z.ZodType<z.output<Schemas[number]> | Fallback<Key>, z.input<Schemas[number]> | Fallback<Key>>;
export function discriminatedUnionWithFallback(
  discriminator: string,
  variants: readonly [z.ZodObject, ...z.ZodObject[]],
) {
  const known = new Set<string>();
  for (const [index, variant] of variants.entries()) {
    const literal = variant.shape[discriminator];
    if (!(literal instanceof z.ZodLiteral)) {
      throw new TypeError(`Variant at index ${index} must declare a literal ${discriminator}.`);
    }
    for (const value of literal.values) {
      if (typeof value !== "string") {
        throw new TypeError(`Variant at index ${index} must use a string ${discriminator}.`);
      }
      if (value === ENUM_FALLBACK) {
        throw new Error(`Variant discriminators must not include "${ENUM_FALLBACK}".`);
      }
      if (known.has(value)) {
        throw new Error(`Discriminator property ${discriminator} has duplicate value ${value}`);
      }
      known.add(value);
    }
  }

  const union = z.discriminatedUnion(discriminator, [
    z.object({ [discriminator]: z.literal(ENUM_FALLBACK) }),
    ...variants.map((variant) => variant.strip()),
  ]);
  const tag = z.object({ [discriminator]: z.string() });
  return z.preprocess((input) => {
    const parsed = tag.safeParse(input);
    const value = parsed.data?.[discriminator];
    return value !== undefined && !known.has(value) ? { [discriminator]: ENUM_FALLBACK } : input;
  }, union);
}

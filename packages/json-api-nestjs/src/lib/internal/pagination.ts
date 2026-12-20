export const PAGINATION = {
  size: {
    default: 20,
    maximum: 200,
  },
} as const;

/**
 * Like `z.coerce.number()`, but a value `Number()` can't convert, such as the prototype-less object
 * oRPC parses `?page[size][x]=1` into, becomes `NaN` so validation fails instead of throwing.
 */
export function toNumber(value: number | string) {
  try {
    return Number(value);
  } catch {
    return Number.NaN;
  }
}

import { z } from "zod/v4";
import type { $ZodType } from "zod/v4/core";

import { queryFilterPreprocessor } from "../../lib/internal/queryFilterPreprocessor";
import type { Filter, FilterTuple } from "../../lib/internal/queryTypes";
import { splitString, wrapString } from "../../lib/internal/splitString";
import type { Field } from "../../lib/types";

export type { Filter, FilterTuple } from "../../lib/internal/queryTypes";

export interface FilterValue {
  filters: FilterTuple;
  schema: $ZodType;
}

export type InternalFilterMap<FieldT extends Field = Field> = Record<FieldT, FilterValue>;

export type FilterMap<FieldT extends Field = Field> = Partial<InternalFilterMap<FieldT>>;

export type FilterSchema<MapT extends InternalFilterMap> = {
  [K in keyof MapT]: ReturnType<typeof fieldFilter<MapT[K]>>;
};

export function filterQuery<const MapT extends InternalFilterMap>(parameters: Readonly<MapT>) {
  const shape = Object.fromEntries(
    Object.entries(parameters).map(([field, value]) => [field, fieldFilter(value)]),
  ) as FilterSchema<MapT>;

  return { filter: z.object(shape).strict().optional() };
}

function fieldFilter<ValueT extends FilterValue>({ filters, schema }: ValueT) {
  const operators = Object.fromEntries(
    filters.map((filter) => [filter, filterValueSchema(filter, schema)]),
  ) as Record<ValueT["filters"][number], ReturnType<typeof filterValueSchema<ValueT["schema"]>>>;

  return z.preprocess(queryFilterPreprocessor, z.object(operators).strict()).optional();
}

function filterValueSchema<SchemaT extends $ZodType>(filter: Filter, schema: SchemaT) {
  const preprocess = filter === "search" ? wrapString : splitString;

  return z.preprocess(preprocess, z.array(schema).min(1).max(10_000)).optional();
}

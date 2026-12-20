import type { GreaterThan, Subtract } from "type-fest";

import type { ApiType, Data, Field, JsonApiDocument, Relationship, Relationships } from "../types";

export type FieldsMap = Record<ApiType, readonly [Field, ...Field[]]>;

/**
 * JSON:API attribute fields for use in fields queries.
 *
 * @template DocumentT - The JSON:API document.
 */
export type AttributeFields<DocumentT extends JsonApiDocument> =
  DocumentT["data"] extends Array<infer R extends Data>
    ? keyof R["attributes"]
    : DocumentT["data"] extends Data
      ? keyof DocumentT["data"]["attributes"]
      : never;

export type Filter = "eq" | "ne" | "gt" | "gte" | "lt" | "lte" | "search";

export type FilterTuple = readonly [Filter, ...Filter[]];

type ArrayableValue<T> = T extends Array<infer ValueT> ? ValueT : T;

export type DocumentRelationshipPaths<
  MapT,
  DocumentT extends JsonApiDocument,
  Depth extends number,
  Prefix extends string,
> =
  GreaterThan<Depth, 0> extends true
    ? ArrayableValue<DocumentT["data"]> extends { relationships?: infer Relation }
      ? Relation extends Relationships
        ? {
            [K in keyof Relation]: K extends string
              ? NonNullable<Relation[K]> extends Relationship
                ? ArrayableValue<NonNullable<Relation[K]>["data"]> extends {
                    type?: infer RelationT;
                  }
                  ? RelationT extends keyof MapT
                    ? | `${Prefix}${K}`
                      | DocumentRelationshipPaths<
                          MapT,
                          Extract<MapT[RelationT], JsonApiDocument>,
                          Subtract<Depth, 1>,
                          `${Prefix}${K}.`
                        >
                    : never
                  : never
                : never
              : never;
          }[keyof Relation]
        : never
      : never
    : never;

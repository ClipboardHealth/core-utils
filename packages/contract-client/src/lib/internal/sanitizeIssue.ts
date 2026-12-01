import { type SchemaIssue } from "@orpc/contract";
import { z } from "zod";

import { type ContractValidationIssue } from "../contractClientError";

class MapEntry {
  public constructor(public readonly schemas: { key: unknown; value: unknown }) {}
}

interface PathStep {
  known: boolean;
  schemas: unknown[];
}

export function sanitizeIssue(issue: SchemaIssue, schema: unknown): ContractValidationIssue {
  let schemas = [schema];
  const path = (issue.path ?? []).map((segment) => {
    const key = typeof segment === "object" ? segment.key : segment;
    const seen = new Set<unknown>();
    const steps = schemas.flatMap((candidate) =>
      expandSchemas(candidate, seen).map((expanded) => stepSchema(expanded, key)),
    );
    schemas = [...new Set(steps.flatMap((step) => step.schemas))];
    return steps.some((step) => step.known) ? String(key) : "*";
  });
  return {
    ...("code" in issue && typeof issue.code === "string" ? { code: issue.code } : {}),
    path: path.join("."),
  };
}

function expandSchemas(schema: unknown, seen: Set<unknown>): unknown[] {
  if (schema instanceof MapEntry) {
    return [schema];
  }
  if (!(schema instanceof z.ZodType) || seen.has(schema)) {
    return [];
  }
  seen.add(schema);
  const children = unwrapSchema(schema);
  return children === undefined
    ? [schema]
    : children.flatMap((child) => expandSchemas(child, seen));
}

function unwrapSchema(schema: unknown): unknown[] | undefined {
  if (
    schema instanceof z.ZodOptional ||
    schema instanceof z.ZodNullable ||
    schema instanceof z.ZodBranded ||
    schema instanceof z.ZodReadonly ||
    schema instanceof z.ZodPromise
  ) {
    return childSchemas(schema.unwrap());
  }
  if (schema instanceof z.ZodUnion || schema instanceof z.ZodDiscriminatedUnion) {
    const options: unknown[] = schema.options;
    return options;
  }
  return unwrapOtherSchema(schema);
}

function unwrapOtherSchema(schema: unknown): unknown[] | undefined {
  if (schema instanceof z.ZodDefault) {
    return childSchemas(schema.removeDefault());
  }
  if (schema instanceof z.ZodCatch) {
    return childSchemas(schema.removeCatch());
  }
  if (schema instanceof z.ZodEffects) {
    return childSchemas(schema.innerType());
  }
  if (schema instanceof z.ZodLazy) {
    return childSchemas(schema.schema);
  }
  if (schema instanceof z.ZodPipeline) {
    return childSchemas(schema._def.in, schema._def.out);
  }
  if (schema instanceof z.ZodIntersection) {
    return childSchemas(schema._def.left, schema._def.right);
  }
  return undefined;
}

function stepSchema(schema: unknown, key: PropertyKey): PathStep {
  if (schema instanceof z.ZodObject) {
    const shape: Record<PropertyKey, unknown> = schema.shape;
    const known = Object.hasOwn(shape, key);
    return { known, schemas: [known ? shape[key] : schema._def.catchall] };
  }
  if (schema instanceof z.ZodArray && typeof key === "number") {
    return { known: true, schemas: [schema.element] };
  }
  if (schema instanceof z.ZodTuple && typeof key === "number") {
    return { known: true, schemas: [schema.items[key] ?? schema._def.rest] };
  }
  return stepDynamicSchema(schema, key);
}

function stepDynamicSchema(schema: unknown, key: PropertyKey): PathStep {
  if (schema instanceof z.ZodRecord) {
    return { known: false, schemas: [schema.valueSchema] };
  }
  if (schema instanceof z.ZodMap) {
    return {
      known: false,
      schemas: [new MapEntry({ key: schema.keySchema, value: schema.valueSchema })],
    };
  }
  if (schema instanceof MapEntry) {
    return {
      known: false,
      schemas: [key === "key" ? schema.schemas.key : schema.schemas.value],
    };
  }
  return { known: false, schemas: [] };
}

function childSchemas(...schemas: unknown[]): unknown[] {
  return schemas;
}

import { isDefined, isNil } from "@clipboard-health/util-ts";
import { type SchemaIssue } from "@orpc/contract";
import { z } from "zod";

import { type ContractValidationIssue } from "../contractClientError";

const MAX_SCHEMA_WORK = 1024;
const ZOD_V3_KINDS = new Set<unknown>(Object.values(z.ZodFirstPartyTypeKind));

class MapEntry {
  public constructor(public readonly schemas: { key: unknown; value: unknown }) {}
}

interface PathStep {
  known: boolean;
  schemas: unknown[];
}

type ZodSchema = Record<string, unknown> & { _def: Record<string, unknown> };
type TraversableSchema = ZodSchema | MapEntry;

interface WorkBudget {
  remaining: number;
}

export function sanitizeIssue(issue: SchemaIssue, schema: unknown): ContractValidationIssue {
  let schemas = [schema];
  const budget = { remaining: MAX_SCHEMA_WORK };
  const path = (issue.path ?? []).map((segment) => {
    const key = typeof segment === "object" ? segment.key : segment;
    const seen = new Set<unknown>();
    const steps = schemas.flatMap((candidate) =>
      expandSchemas(candidate, seen, budget).map((expanded) => {
        if (budget.remaining <= 0) {
          return { known: false, schemas: [] };
        }
        budget.remaining -= 1;
        return stepSchema(expanded, key);
      }),
    );
    schemas = [...new Set(steps.flatMap((step) => step.schemas))];
    return budget.remaining > 0 && steps.some((step) => step.known) ? String(key) : "*";
  });
  return {
    ...("code" in issue && typeof issue.code === "string" ? { code: issue.code } : {}),
    path: path.join("."),
  };
}

function expandSchemas(
  schema: unknown,
  seen: Set<unknown>,
  budget: WorkBudget,
): TraversableSchema[] {
  if (budget.remaining <= 0) {
    return [];
  }
  budget.remaining -= 1;
  if (schema instanceof MapEntry) {
    return [schema];
  }
  if (!isZodSchema(schema) || seen.has(schema)) {
    return [];
  }
  seen.add(schema);
  const children = unwrapSchema(schema._def);
  if (isNil(children)) {
    return [schema];
  }
  const expanded: TraversableSchema[] = [];
  for (const child of children) {
    if (budget.remaining <= 0) {
      break;
    }
    expanded.push(...expandSchemas(child, seen, budget));
  }
  return expanded;
}

function unwrapSchema(definition: Record<string, unknown>): unknown[] | undefined {
  switch (definition["typeName"]) {
    case z.ZodFirstPartyTypeKind.ZodOptional:
    case z.ZodFirstPartyTypeKind.ZodNullable:
    case z.ZodFirstPartyTypeKind.ZodReadonly:
    case z.ZodFirstPartyTypeKind.ZodDefault:
    case z.ZodFirstPartyTypeKind.ZodCatch:
      return [definition["innerType"]];
    case z.ZodFirstPartyTypeKind.ZodBranded:
    case z.ZodFirstPartyTypeKind.ZodPromise:
      return [definition["type"]];
    case z.ZodFirstPartyTypeKind.ZodUnion:
    case z.ZodFirstPartyTypeKind.ZodDiscriminatedUnion:
      return isSchemaArray(definition["options"]) ? definition["options"] : [];
    case z.ZodFirstPartyTypeKind.ZodEffects:
      return [definition["schema"]];
    case z.ZodFirstPartyTypeKind.ZodLazy:
      return isSchemaFactory(definition["getter"]) ? [definition["getter"]()] : [];
    case z.ZodFirstPartyTypeKind.ZodPipeline:
      return [definition["in"], definition["out"]];
    case z.ZodFirstPartyTypeKind.ZodIntersection:
      return [definition["left"], definition["right"]];
    default:
      return undefined;
  }
}

function stepSchema(schema: TraversableSchema, key: PropertyKey): PathStep {
  if (schema instanceof MapEntry) {
    return {
      known: false,
      schemas: [key === "key" ? schema.schemas.key : schema.schemas.value],
    };
  }
  const definition = schema._def;
  switch (definition["typeName"]) {
    case z.ZodFirstPartyTypeKind.ZodObject: {
      const shape = schema["shape"];
      if (!isRecord(shape)) {
        return { known: false, schemas: [] };
      }
      const known = Object.hasOwn(shape, key);
      return { known, schemas: [known ? Reflect.get(shape, key) : definition["catchall"]] };
    }
    case z.ZodFirstPartyTypeKind.ZodArray:
      return typeof key === "number"
        ? { known: true, schemas: [definition["type"]] }
        : { known: false, schemas: [] };
    case z.ZodFirstPartyTypeKind.ZodTuple:
      return typeof key === "number" && Array.isArray(definition["items"])
        ? { known: true, schemas: [definition["items"][key] ?? definition["rest"]] }
        : { known: false, schemas: [] };
    case z.ZodFirstPartyTypeKind.ZodRecord:
    case z.ZodFirstPartyTypeKind.ZodSet:
      return { known: false, schemas: [definition["valueType"]] };
    case z.ZodFirstPartyTypeKind.ZodMap:
      return {
        known: false,
        schemas: [new MapEntry({ key: definition["keyType"], value: definition["valueType"] })],
      };
    default:
      return { known: false, schemas: [] };
  }
}

/** Zod v3 from any module instance: its Standard Schema vendor plus a first-party type name. */
function isZodSchema(schema: unknown): schema is ZodSchema {
  return (
    isRecord(schema) &&
    isRecord(schema["~standard"]) &&
    schema["~standard"]["vendor"] === "zod" &&
    isRecord(schema["_def"]) &&
    ZOD_V3_KINDS.has(schema["_def"]["typeName"])
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && isDefined(value) && !Array.isArray(value);
}

function isSchemaArray(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

function isSchemaFactory(value: unknown): value is () => unknown {
  return typeof value === "function";
}

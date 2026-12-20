import { isDefined, isNil } from "@clipboard-health/util-ts";
import { type SchemaIssue } from "@orpc/contract";
import { z } from "zod/v3";

import { type ContractValidationIssue } from "../contractClientError";

const MAX_SCHEMA_WORK = 1024;
const ZOD_V3_KINDS = new Set<unknown>(Object.values(z.ZodFirstPartyTypeKind));
const ZOD_V4_TYPES = new Set<unknown>([
  "string",
  "number",
  "int",
  "boolean",
  "bigint",
  "symbol",
  "null",
  "undefined",
  "void",
  "never",
  "any",
  "unknown",
  "date",
  "object",
  "record",
  "file",
  "array",
  "tuple",
  "union",
  "intersection",
  "map",
  "set",
  "enum",
  "literal",
  "nullable",
  "optional",
  "nonoptional",
  "success",
  "transform",
  "default",
  "prefault",
  "catch",
  "nan",
  "pipe",
  "readonly",
  "template_literal",
  "promise",
  "lazy",
  "custom",
]);

class MapEntry {
  public constructor(public readonly schemas: { version: 3 | 4; key: unknown; value: unknown }) {}
}

interface PathStep {
  keyKind: "known" | "dynamic" | "unknown";
  schemas: unknown[];
  indexedFallback?: unknown[];
}

type Definition = Record<string, unknown>;
interface ZodV3Schema {
  version: 3;
  definition: Definition;
  source: Record<string, unknown>;
}
type ZodSchema = ZodV3Schema | { version: 4; definition: Definition };
type TraversableSchema = ZodSchema | MapEntry;

interface WorkBudget {
  remaining: number;
}

export function sanitizeIssue(issue: SchemaIssue, schema: unknown): ContractValidationIssue {
  let schemas = [schema];
  const budget = { remaining: MAX_SCHEMA_WORK };
  const path = (issue.path ?? []).map((segment) => {
    try {
      const key = typeof segment === "object" ? segment.key : segment;
      const context = { seen: new Set<unknown>(), budget, key };
      const steps: PathStep[] = schemas.flatMap((candidate) =>
        expandSchemas(candidate, context).map((expanded): PathStep => {
          if (budget.remaining <= 0) {
            return { keyKind: "unknown", schemas: [] };
          }
          budget.remaining -= 1;
          return stepSchema(expanded, key);
        }),
      );
      schemas = [...new Set(steps.flatMap((step) => step.schemas))];
      // Only try indexed collection paths when the direct v4 path cannot continue.
      // A real field named "value" must not also select the map's entry value schema.
      if (schemas.length === 0) {
        schemas = [...new Set(steps.flatMap((step) => step.indexedFallback ?? []))];
      }
      // Issues do not identify the failing pipeline stage or branch. A dynamic key
      // can look like a declared field or array index in a different candidate.
      return typeof key !== "symbol" &&
        budget.remaining > 0 &&
        steps.some((step) => step.keyKind === "known") &&
        !steps.some((step) => step.keyKind === "dynamic")
        ? String(key)
        : "*";
    } catch {
      // A throwing shape or lazy getter leaves no verified schema for the remaining path.
      schemas = [];
      return "*";
    }
  });
  return {
    ...("code" in issue && typeof issue.code === "string" ? { code: issue.code } : {}),
    path: path.join("."),
  };
}

function expandSchemas(
  schema: unknown,
  context: { seen: Set<unknown>; budget: WorkBudget; key: PropertyKey },
): TraversableSchema[] {
  const { seen, budget, key } = context;
  if (budget.remaining <= 0) {
    return [];
  }
  budget.remaining -= 1;
  if (schema instanceof MapEntry) {
    return [schema];
  }
  const zod = readZodSchema(schema);
  if (isNil(zod) || seen.has(schema)) {
    return [];
  }
  seen.add(schema);
  const children =
    zod.version === 4 ? unwrapV4Schema(zod.definition) : unwrapV3Schema(zod.definition);
  if (isNil(children)) {
    return [zod];
  }
  const expanded: TraversableSchema[] = [];
  if (zod.version === 4 && zod.definition["type"] === "set" && typeof key === "number") {
    expanded.push(zod);
  }
  for (const child of children) {
    if (budget.remaining <= 0) {
      break;
    }
    expanded.push(...expandSchemas(child, context));
  }
  return expanded;
}

function unwrapV3Schema(definition: Definition): unknown[] | undefined {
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

function unwrapV4Schema(definition: Definition): unknown[] | undefined {
  switch (definition["type"]) {
    case "optional":
    case "nullable":
    case "nonoptional":
    case "default":
    case "prefault":
    case "catch":
    case "readonly":
    case "promise":
      return [definition["innerType"]];
    case "union":
      return isSchemaArray(definition["options"]) ? definition["options"] : [];
    case "intersection":
      return [definition["left"], definition["right"]];
    case "pipe":
      return [definition["in"], definition["out"]];
    case "lazy":
      return isSchemaFactory(definition["getter"]) ? [definition["getter"]()] : [];
    case "set":
      // Zod v4 can report the element issue directly, without a set position.
      return [definition["valueType"]];
    default:
      return undefined;
  }
}

function stepSchema(schema: TraversableSchema, key: PropertyKey): PathStep {
  if (schema instanceof MapEntry) {
    const children = key === "key" || key === "value" ? [schema.schemas[key]] : [];
    return schema.schemas.version === 3
      ? { keyKind: "unknown", schemas: children }
      : { keyKind: "unknown", schemas: [], indexedFallback: children };
  }
  return schema.version === 4 ? stepV4Schema(schema.definition, key) : stepV3Schema(schema, key);
}

function stepV3Schema(schema: ZodV3Schema, key: PropertyKey): PathStep {
  const { definition } = schema;
  switch (definition["typeName"]) {
    case z.ZodFirstPartyTypeKind.ZodObject:
      return stepObject({ shape: schema.source["shape"], catchall: definition["catchall"], key });
    case z.ZodFirstPartyTypeKind.ZodArray:
      return stepArray(definition["type"], key);
    case z.ZodFirstPartyTypeKind.ZodTuple:
      return stepTuple(definition, key, 3);
    case z.ZodFirstPartyTypeKind.ZodRecord:
    case z.ZodFirstPartyTypeKind.ZodSet:
      return { keyKind: "dynamic", schemas: [definition["valueType"]] };
    case z.ZodFirstPartyTypeKind.ZodMap:
      return { keyKind: "dynamic", schemas: [mapEntry(definition, 3)] };
    default:
      return { keyKind: "unknown", schemas: [] };
  }
}

function stepV4Schema(definition: Definition, key: PropertyKey): PathStep {
  switch (definition["type"]) {
    case "object":
      return stepObject({ shape: definition["shape"], catchall: definition["catchall"], key });
    case "array":
      return stepArray(definition["element"], key);
    case "tuple":
      return stepTuple(definition, key, 4);
    case "record":
      return { keyKind: "dynamic", schemas: [definition["valueType"]] };
    case "set":
      return { keyKind: "unknown", schemas: [], indexedFallback: [definition["valueType"]] };
    case "map":
      // A v4 map can prefix a value issue with the map key instead of an entry index and side.
      return {
        keyKind: "dynamic",
        schemas:
          typeof key === "number"
            ? [definition["valueType"], mapEntry(definition, 4)]
            : [definition["valueType"]],
      };
    default:
      return { keyKind: "unknown", schemas: [] };
  }
}

function mapEntry(definition: Definition, version: 3 | 4): MapEntry {
  return new MapEntry({ version, key: definition["keyType"], value: definition["valueType"] });
}

function stepObject(parameters: { shape: unknown; catchall: unknown; key: PropertyKey }): PathStep {
  const { shape, catchall, key } = parameters;
  if (!isRecord(shape)) {
    return { keyKind: "unknown", schemas: [] };
  }
  if (Object.hasOwn(shape, key)) {
    return stepChild(Reflect.get(shape, key));
  }
  const fallback = readZodSchema(catchall);
  if (
    isNil(fallback) ||
    fallback.definition["typeName"] === z.ZodFirstPartyTypeKind.ZodNever ||
    fallback.definition["type"] === "never"
  ) {
    return { keyKind: "unknown", schemas: [] };
  }
  return { keyKind: "dynamic", schemas: [catchall] };
}

function stepChild(child: unknown): PathStep {
  return isDefined(readZodSchema(child))
    ? { keyKind: "known", schemas: [child] }
    : { keyKind: "unknown", schemas: [] };
}

function stepArray(element: unknown, key: PropertyKey): PathStep {
  return typeof key === "number" ? stepChild(element) : { keyKind: "unknown", schemas: [] };
}

function stepTuple(definition: Definition, key: PropertyKey, version: 3 | 4): PathStep {
  const items = definition["items"];
  if (typeof key !== "number" || !isSchemaArray(items)) {
    return { keyKind: "unknown", schemas: [] };
  }
  if (key < items.length) {
    return stepChild(items[key]);
  }
  // Preserve v3's excess-item indices. A v4 index needs a matching item or rest schema.
  return isNil(definition["rest"])
    ? { keyKind: version === 3 ? "known" : "unknown", schemas: [] }
    : stepChild(definition["rest"]);
}

/** Structural checks also recognize schemas from a different copy of Zod. */
function readZodSchema(schema: unknown): ZodSchema | undefined {
  if (
    !isRecord(schema) ||
    !isRecord(schema["~standard"]) ||
    schema["~standard"]["vendor"] !== "zod"
  ) {
    return undefined;
  }
  const internals = schema["_zod"];
  if (
    isRecord(internals) &&
    isRecord(internals["def"]) &&
    ZOD_V4_TYPES.has(internals["def"]["type"]) &&
    typeof internals["run"] === "function"
  ) {
    return { version: 4, definition: internals["def"] };
  }
  const definition = schema["_def"];
  return isRecord(definition) && ZOD_V3_KINDS.has(definition["typeName"])
    ? { version: 3, definition, source: schema }
    : undefined;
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

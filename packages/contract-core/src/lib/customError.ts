import type { StandardSchemaV1 } from "@standard-schema/spec";

/**
 * Marks custom error schemas and responses across copies of this package, such as its CommonJS and
 * ESM builds loaded together. It's set at runtime only, so public types never name it.
 */
const CUSTOM_ERROR = Symbol.for("@clipboard-health/contract-core/custom-error/v1");

/** A custom error response: its original body and optional response headers. */
export interface CustomErrorDocument<Body = unknown> {
  body: Body;
  headers?: Record<string, string>;
}

/** The validated value of a custom error schema. Read it with `getCustomErrorResponse`. */
export interface CustomErrorResponse {
  readonly document: CustomErrorDocument;
}

/** The Standard Schema a `customError` declaration validates its error data with. */
export interface CustomErrorBodySchema<
  BodySchema extends StandardSchemaV1,
> extends StandardSchemaV1<
  CustomErrorDocument<StandardSchemaV1.InferInput<BodySchema>>,
  CustomErrorResponse
> {
  readonly bodySchema: BodySchema;
}

/** A custom error declaration, for a contract's error map. */
export interface CustomErrorDeclaration<BodySchema extends StandardSchemaV1> {
  status: number;
  data: CustomErrorBodySchema<BodySchema>;
}

type ValidationResult = StandardSchemaV1.Result<CustomErrorResponse>;

export function customError<BodySchema extends StandardSchemaV1>(params: {
  status: number;
  body: BodySchema;
}): CustomErrorDeclaration<BodySchema> {
  const { status, body } = params;
  return { status, data: createBodySchema(body) };
}

export function getCustomErrorResponse(params: { data: unknown }): CustomErrorDocument | undefined {
  const { data } = params;
  return isCustomErrorResponse(data) ? data.document : undefined;
}

export function getCustomErrorBodySchema(params: {
  schema: unknown;
}): StandardSchemaV1 | undefined {
  const { schema } = params;
  return isCustomErrorBodySchema(schema) ? schema.bodySchema : undefined;
}

function createBodySchema<BodySchema extends StandardSchemaV1>(
  bodySchema: BodySchema,
): CustomErrorBodySchema<BodySchema> {
  return brand(
    {
      bodySchema,
      "~standard": {
        version: 1,
        vendor: "clipboard-custom-error",
        validate: (input): ValidationResult | Promise<ValidationResult> => {
          const isResponse = isCustomErrorResponse(input);
          // Issue paths are relative to the validated input, which wraps a marked response's fields.
          const documentPath = isResponse ? ["document"] : [];
          const parsed = parseDocument(isResponse ? input.document : input);
          if ("issues" in parsed) {
            return { issues: prefixIssuePaths({ issues: parsed.issues, prefix: documentPath }) };
          }
          const { document } = parsed;

          function toResult(result: StandardSchemaV1.Result<unknown>): ValidationResult {
            if (result.issues) {
              return {
                issues: prefixIssuePaths({
                  issues: result.issues,
                  prefix: [...documentPath, "body"],
                }),
              };
            }
            return { value: createResponse(document) };
          }

          const result = bodySchema["~standard"].validate(document.body);
          return result instanceof Promise ? result.then(toResult) : toResult(result);
        },
      },
    },
    "schema",
  );
}

function parseDocument(
  input: unknown,
): { document: CustomErrorDocument } | { issues: StandardSchemaV1.Issue[] } {
  if (!isPlainObject(input)) {
    return { issues: [{ message: "Expected an object", path: [] }] };
  }
  const { body, headers } = input;
  if (headers === undefined) {
    return { document: { body } };
  }
  if (!isPlainObject(headers)) {
    return { issues: [{ message: "Expected an object of string values", path: ["headers"] }] };
  }
  const stringHeaders: Record<string, string> = {};
  const issues: StandardSchemaV1.Issue[] = [];
  for (const [name, value] of Object.entries(headers)) {
    if (typeof value === "string") {
      stringHeaders[name] = value;
    } else {
      issues.push({ message: "Expected a string", path: ["headers", name] });
    }
  }
  return issues.length > 0 ? { issues } : { document: { body, headers: stringHeaders } };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function createResponse(document: CustomErrorDocument): CustomErrorResponse {
  return brand({ document }, "response");
}

function brand<T extends object>(value: T, kind: "schema" | "response"): T {
  return Object.defineProperty(value, CUSTOM_ERROR, { value: kind, enumerable: false });
}

function prefixIssuePaths(params: {
  issues: readonly StandardSchemaV1.Issue[];
  prefix: string[];
}): StandardSchemaV1.Issue[] {
  const { issues, prefix } = params;
  return issues.map((issue) => ({ ...issue, path: [...prefix, ...(issue.path ?? [])] }));
}

function isCustomErrorResponse(data: unknown): data is CustomErrorResponse {
  return (
    typeof data === "object" &&
    data !== null &&
    CUSTOM_ERROR in data &&
    data[CUSTOM_ERROR] === "response" &&
    "document" in data
  );
}

function isCustomErrorBodySchema(
  schema: unknown,
): schema is CustomErrorBodySchema<StandardSchemaV1> {
  return (
    typeof schema === "object" &&
    schema !== null &&
    CUSTOM_ERROR in schema &&
    schema[CUSTOM_ERROR] === "schema" &&
    "bodySchema" in schema
  );
}

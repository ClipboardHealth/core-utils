import { deepFreeze } from "../deepFreeze";
import type { ZodErrorLike, ZodIssueLike } from "./isZodErrorLike";
import { toError } from "./toError";

/**
 * Standard error codes used across microservices.
 */
export const ERROR_CODES = {
  badRequest: "badRequest",
  unauthorized: "unauthorized",
  forbidden: "forbidden",
  notFound: "notFound",
  conflict: "conflict",
  unprocessableEntity: "unprocessableEntity",
  tooManyRequests: "tooManyRequests",
  internal: "internal",
} as const;

// oxlint-disable-next-line typescript/ban-types -- (string & {}) keeps the literal-union intact—so we get autocomplete for the built-ins *and* accept any other string.
export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES] | (string & {});

const ERROR_METADATA = {
  badRequest: {
    status: 400,
    title: "Invalid or malformed request",
  },
  unauthorized: {
    status: 401,
    title: "Invalid or missing credentials",
  },
  forbidden: {
    status: 403,
    title: "Access to resource denied",
  },
  notFound: {
    status: 404,
    title: "Resource not found",
  },
  conflict: {
    status: 409,
    title: "Conflict with server state",
  },
  unprocessableEntity: {
    status: 422,
    title: "Request failed validation",
  },
  tooManyRequests: {
    status: 429,
    title: "Request limit exceeded",
  },
  internal: {
    status: 500,
    title: "Internal server error",
  },
} as const;
type Status = (typeof ERROR_METADATA)[keyof typeof ERROR_METADATA]["status"];

export interface ServiceIssue {
  /**
   * - Use {@link ERROR_CODES}
   * – Or pass any custom string (e.g. "invalidPromoCode") for new cases
   */
  code?: ErrorCode;

  /** Details about what caused the issue */
  message?: string | undefined;

  /** Path to issue location */
  path?: Array<string | number>;

  /**
   * Short, reusable summary of the problem (`errors.title`).
   * Keep it concise and localizable (e.g. "Invalid Input").
   */
  title?: string;

  /**
   * HTTP status code (`errors.status` in JSON:API).
   */
  status?: Status;
}

export type ErrorSource = "header" | "parameter" | "pointer";

export type ServiceErrorParams =
  // Message string
  | string
  | {
      /** Error cause */
      cause?: unknown;
      /** Unique identifier for the issue */
      id?: string;
      /** Array of issues contributing to the error */
      issues: readonly ServiceIssue[];
      /**
       * Source of the error
       *
       * @see {@link https://jsonapi.org/format/#error-objects}
       */
      source?: ErrorSource | undefined;
    };

export interface Issue extends ServiceIssue {
  code: Required<ServiceIssue>["code"];
}

/**
 * Error class for service-level errors, convertible to JSON:API errors.
 */
export class ServiceError extends Error {
  /**
   * Converts an unknown value to a `ServiceError`. Typically called from `catch` blocks.
   *
   * @param value - The value to convert, which can be any type
   * @returns If the value is already a `ServiceError`, returns it unchanged. Otherwise, convert it
   *          to a `ServiceError`.
   */
  public static fromUnknown<E extends ServiceError>(value: E): E;
  public static fromUnknown(value: unknown): ServiceError;
  public static fromUnknown(value: unknown): ServiceError {
    if (value instanceof ServiceError) {
      return value;
    }

    const error = toError(value);
    return new ServiceError({
      issues: [{ code: ERROR_CODES.internal, message: error.message }],
      cause: error,
    });
  }

  /**
   * Converts a ZodError to a `ServiceError`.
   *
   * @param error - A ZodError
   * @returns The converted `ServiceError`
   */
  public static fromZodError(
    error: ZodErrorLike,
    options?: { source?: ErrorSource },
  ): ServiceError {
    return new ServiceError({
      cause: error,
      issues: error.issues.map((issue) => toServiceIssue(issue, options?.source)),
      source: options?.source,
    });
  }

  /**
   * Merges multiple ServiceErrors into a single ServiceError.
   * Combines all issues from the input errors and uses the highest status code.
   *
   * @param error - The primary error
   * @param errors - Additional ServiceErrors
   * @returns New ServiceError containing all issues from input errors
   */
  public static merge<E extends ServiceError>(error: E): E;
  public static merge(
    error: ServiceError,
    additionalError: ServiceError,
    ...errors: readonly ServiceError[]
  ): ServiceError;
  public static merge(error: unknown, ...errors: readonly unknown[]): ServiceError;
  public static merge(error: unknown, ...errors: readonly unknown[]): ServiceError {
    const firstError = error instanceof ServiceError ? error : ServiceError.fromUnknown(error);
    if (errors.length === 0) {
      return firstError;
    }

    const additionalErrors = errors.map((error_) =>
      error_ instanceof ServiceError ? error_ : ServiceError.fromUnknown(error_),
    );
    const merged = new ServiceError({
      cause: firstError.cause ?? firstError,
      issues: [...firstError.issues, ...additionalErrors.flatMap((error_) => error_.issues)],
    });
    // An empty error contributes a status even though it contributes no issues.
    const status = additionalErrors.reduce(
      (highest, current) => (current.status > highest ? current.status : highest),
      firstError.status,
    );
    return Object.assign(merged, { status });
  }

  /**
   * Creates a ServiceError from a JSON:API error object
   * @see {@link https://jsonapi.org/format/#error-objects}
   * @param jsonApiError - JSON:API error object
   * @returns New ServiceError instance
   */
  public static fromJsonApi(jsonApiError: {
    errors: Array<{
      id?: string;
      status?: `${Status}`;
      code?: ErrorCode;
      title?: string;
      detail?: string;
      source?: Record<string, string>;
    }>;
  }): ServiceError {
    const issues = jsonApiError.errors.map((error) => {
      const path = Object.values(error.source ?? {})?.[0]
        ?.split("/")
        .filter(Boolean);

      return toIssue({
        code: error.code ?? ERROR_CODES.internal,
        message: error.detail,
        ...(error.title ? { title: error.title } : undefined),
        ...(error.status ? { status: Number(error.status) as Status } : undefined),
        ...(path && path.length > 0 && { path }),
      });
    });

    return new ServiceError({
      id: jsonApiError.errors[0]?.id ?? "",
      issues,
    });
  }

  public readonly id: string;
  public readonly issues: readonly Issue[];
  public readonly status: Status;
  public readonly source: ErrorSource;

  /**
   * Creates a new `ServiceError`
   * @param parameters - Issues contributing to the error or a message string
   */
  public constructor(parameters: ServiceErrorParams) {
    const params =
      typeof parameters === "string"
        ? {
            cause: undefined,
            id: undefined,
            issues: [toIssue({ message: parameters })],
            source: undefined,
          }
        : { ...parameters, issues: parameters.issues.map(toIssue) };
    super(createServiceErrorMessage(params.issues));

    const { cause, id, issues, source } = params;
    this.cause = cause;
    this.id = id ?? crypto.randomUUID();
    this.issues = deepFreeze(issues);
    this.name = "ServiceError";
    this.source = source ?? "pointer";
    this.status =
      issues.length === 0
        ? ERROR_METADATA.internal.status
        : (Math.max(...issues.map(getStatusFromIssue)) as Status);

    /**
     * Maintain proper prototype chain in transpiled code
     * @see {@link https://www.typescriptlang.org/docs/handbook/release-notes/typescript-2-2.html#support-for-newtarget}
     */
    Object.setPrototypeOf(this, new.target.prototype);
  }

  /**
   * Return string representation of the error for logging.
   */
  public override toString(): string {
    return `${this.name}[${this.id}]: ${this.message}`;
  }

  /**
   * Converts the error to JSON:API format
   * @see {@link https://jsonapi.org/format/#error-objects}
   * @returns Object conforming to JSON:API error format
   */
  public toJsonApi() {
    return {
      errors: this.issues.map((issue) => ({
        id: this.id,
        status: String(getStatusFromIssue(issue)),
        code: issue.code,
        ...(issue.title === undefined ? undefined : { title: issue.title }),
        ...(issue.message && { detail: issue.message }),
        ...(issue.path && {
          source: {
            [this.source]: `/${issue.path.join("/")}`,
          },
        }),
      })),
    };
  }
}

export function fromZodIssue<T extends ZodIssueLike>(issue: T): ServiceIssue {
  return toServiceIssue(issue);
}

function toServiceIssue(issue: ZodIssueLike, source: ErrorSource = "pointer"): ServiceIssue {
  return {
    code: ERROR_CODES.badRequest,
    message: issue.message,
    path: issue.path.map((segment) => {
      if (typeof segment !== "symbol") {
        return segment;
      }

      const key = String(segment);
      return source === "pointer" ? key.replaceAll("~", "~0").replaceAll("/", "~1") : key;
    }),
  };
}

/**
 * Creates a human-readable error message from an array of service issues
 * @param issues - Array of issues to include in the message
 * @returns Message string in format "[code1]: detail1; [code2]: detail2"
 */
function createServiceErrorMessage(issues: readonly Issue[]): string {
  if (issues.length === 0) {
    return "[unknown]";
  }

  return issues
    .map((issue) => {
      const message = issue.message ? `: ${issue.message}` : "";
      const path = issue.path && issue.path.length > 0 ? ` at "${issue.path.join(".")}"` : "";
      return `[${issue.code}]${message}${path}`;
    })
    .join("; ");
}

function toIssue(issue: ServiceIssue): Issue {
  const code = issue.code ?? ERROR_CODES.internal;
  const title =
    issue.title ?? (isKeyOf(code, ERROR_METADATA) ? ERROR_METADATA[code].title : undefined);
  return {
    code,
    ...(issue.message === undefined ? undefined : { message: issue.message }),
    ...(issue.path === undefined ? undefined : { path: issue.path }),
    ...(issue.status === undefined ? undefined : { status: issue.status }),
    ...(title === undefined ? undefined : { title }),
  };
}

function isKeyOf<T extends Record<string, unknown>>(
  field: string | number | symbol,
  object: T,
): field is keyof T {
  return field in object;
}

function getStatusFromIssue(issue: ServiceIssue): Status {
  return (
    issue.status ??
    (issue.code !== undefined && isKeyOf(issue.code, ERROR_METADATA)
      ? ERROR_METADATA[issue.code].status
      : ERROR_METADATA.internal.status)
  );
}

import { ORPCError } from "@orpc/client";
import { type Route, type SchemaIssue, ValidationError } from "@orpc/contract";

import {
  type ContractClientError,
  ContractClientHttpError,
  ContractClientRequestValidationError,
  ContractClientResponseValidationError,
  ContractClientTransportError,
  ContractClientUnexpectedError,
  type ContractValidationIssue,
} from "../contractClientError";
import {
  ORPC_CLIENT_REQUEST_VALIDATION_FAILURE_LOG_MESSAGE,
  ORPC_CLIENT_REQUEST_VALIDATION_FAILURE_METRIC,
  ORPC_CLIENT_RESPONSE_VALIDATION_FAILURE_LOG_MESSAGE,
  ORPC_CLIENT_RESPONSE_VALIDATION_FAILURE_METRIC,
} from "../telemetry";

interface ErrorOptions {
  target: string;
  logger: { error(message: string, metadata: Record<string, unknown>): void };
  metrics?: { increment(name: string, value: number, tags?: Record<string, string>): void };
}

export function mapCallError(parameters: {
  cause: unknown;
  options: ErrorOptions;
  procedure: string;
  route: Route;
}): ContractClientError {
  const { cause, options, procedure } = parameters;
  const call = { target: options.target, procedure, cause };
  const requestValidation =
    cause instanceof ORPCError &&
    cause.code === "BAD_REQUEST" &&
    cause.cause instanceof ValidationError;
  const validationError = requestValidation ? cause.cause : cause;
  if (validationError instanceof ValidationError) {
    return createValidationError({ ...parameters, validationError, requestValidation });
  }
  if (cause instanceof ORPCError) {
    const data: unknown = cause.data;
    const response =
      typeof data === "object" &&
      data !== null &&
      "body" in data &&
      "headers" in data &&
      "status" in data &&
      data.status === cause.status
        ? data
        : undefined;
    return new ContractClientHttpError({
      ...call,
      downstreamStatus: cause.status,
      body: response === undefined ? data : response.body,
      headers: response !== undefined && "headers" in response ? response.headers : undefined,
    });
  }
  const reason = toTransportReason(cause);
  if (reason !== undefined) {
    return new ContractClientTransportError({ ...call, reason });
  }
  return new ContractClientUnexpectedError(call);
}

function toTransportReason(cause: unknown): ContractClientTransportError["reason"] | undefined {
  if (cause instanceof Error && cause.name === "TimeoutError") {
    return "timeout";
  }
  if (cause instanceof Error && cause.name === "AbortError") {
    return "aborted";
  }
  if (
    cause instanceof TypeError &&
    /fetch failed|failed to fetch|networkerror|network request failed|load failed/i.test(
      cause.message,
    )
  ) {
    return "network";
  }
  return undefined;
}

function createValidationError(parameters: {
  cause: unknown;
  options: ErrorOptions;
  procedure: string;
  route: Route;
  validationError: ValidationError;
  requestValidation: boolean;
}): ContractClientRequestValidationError | ContractClientResponseValidationError {
  const { cause, options, procedure, route, validationError, requestValidation } = parameters;
  const call = { target: options.target, procedure, cause };
  const issues = validationError.issues.map(sanitizeIssue);
  const tags = {
    target: options.target,
    procedure,
    ...(route.method === undefined ? {} : { method: route.method }),
    ...(route.path === undefined ? {} : { path: route.path }),
  };
  const error = requestValidation
    ? new ContractClientRequestValidationError({ ...call, issues })
    : new ContractClientResponseValidationError({ ...call, issues });
  // Telemetry must not turn a failed call into a rejected promise.
  try {
    options.logger.error(
      requestValidation
        ? ORPC_CLIENT_REQUEST_VALIDATION_FAILURE_LOG_MESSAGE
        : ORPC_CLIENT_RESPONSE_VALIDATION_FAILURE_LOG_MESSAGE,
      { ...tags, logContext: "ContractClient", issues },
    );
  } catch {
    // The validation error remains available to the caller when its logger fails.
  }
  try {
    options.metrics?.increment(
      requestValidation
        ? ORPC_CLIENT_REQUEST_VALIDATION_FAILURE_METRIC
        : ORPC_CLIENT_RESPONSE_VALIDATION_FAILURE_METRIC,
      1,
      tags,
    );
  } catch {
    // Metrics delivery must not prevent callers from handling the validation error.
  }
  return error;
}

function sanitizeIssue(issue: SchemaIssue): ContractValidationIssue {
  return {
    ...("code" in issue && typeof issue.code === "string" ? { code: issue.code } : {}),
    path: (issue.path ?? [])
      .map((segment) => String(typeof segment === "object" ? segment.key : segment))
      .join("."),
  };
}

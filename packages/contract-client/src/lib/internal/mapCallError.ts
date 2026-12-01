import { isORPCErrorJson, ORPCError } from "@orpc/client";
import { type Route, ValidationError } from "@orpc/contract";
import { fillORPCErrorJsonStatus } from "@orpc/openapi-client/standard";

import {
  type ContractClientError,
  ContractClientHttpError,
  ContractClientRequestValidationError,
  ContractClientResponseValidationError,
  ContractClientTransportError,
  ContractClientUnexpectedError,
} from "../contractClientError";
import {
  ORPC_CLIENT_REQUEST_VALIDATION_FAILURE_LOG_MESSAGE,
  ORPC_CLIENT_REQUEST_VALIDATION_FAILURE_METRIC,
  ORPC_CLIENT_RESPONSE_VALIDATION_FAILURE_LOG_MESSAGE,
  ORPC_CLIENT_RESPONSE_VALIDATION_FAILURE_METRIC,
} from "../telemetry";

import { type CallResponseRecord } from "./preserveHttpError";
import { sanitizeIssue } from "./sanitizeIssue";

interface ErrorOptions {
  logger: { error(message: string, metadata: Record<string, unknown>): void };
  metrics?: { increment(name: string, value: number, tags?: Record<string, string>): void };
}

export function mapCallError(parameters: {
  cause: unknown;
  responseRecord: CallResponseRecord;
  options: ErrorOptions;
  procedure: string;
  route: Route;
  inputSchema: unknown;
  outputSchema: unknown;
}): ContractClientError {
  const { cause, procedure } = parameters;
  const call = { procedure, cause };
  const requestValidation =
    cause instanceof ORPCError &&
    cause.code === "BAD_REQUEST" &&
    cause.cause instanceof ValidationError;
  const validationError = requestValidation ? cause.cause : cause;
  if (validationError instanceof ValidationError) {
    return createValidationError({ ...parameters, validationError, requestValidation });
  }
  const { response } = parameters.responseRecord;
  if (response !== undefined && (response.status < 200 || response.status >= 300)) {
    const errorJson = fillORPCErrorJsonStatus(response.body, response.status);
    return new ContractClientHttpError({
      ...call,
      downstreamStatus: response.status,
      headers: response.headers,
      body: isORPCErrorJson(errorJson) ? errorJson.data : response.body,
    });
  }
  const reason = toTransportReason(cause);
  if (reason !== undefined) {
    return new ContractClientTransportError({ ...call, reason });
  }
  return new ContractClientUnexpectedError(call);
}

function toTransportReason(cause: unknown): ContractClientTransportError["reason"] | undefined {
  let current = cause;
  for (let depth = 0; depth < MAX_CAUSE_DEPTH && current instanceof Error; depth += 1) {
    if (current.name === "TimeoutError") {
      return "timeout";
    }
    if (current.name === "AbortError") {
      return "aborted";
    }
    current = current.cause;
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
  inputSchema: unknown;
  outputSchema: unknown;
  validationError: ValidationError;
  requestValidation: boolean;
}): ContractClientRequestValidationError | ContractClientResponseValidationError {
  const { cause, options, procedure, route, validationError, requestValidation } = parameters;
  const call = { procedure, cause };
  const schema = requestValidation ? parameters.inputSchema : parameters.outputSchema;
  const issues = validationError.issues.map((issue) => sanitizeIssue(issue, schema));
  const tags = {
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

const MAX_CAUSE_DEPTH = 3;

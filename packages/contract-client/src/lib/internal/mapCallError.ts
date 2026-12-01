import { apiErrors } from "@clipboard-health/contract-core";
import { fallbackORPCErrorStatus, ORPCError } from "@orpc/client";
import { type ErrorMap, type Route, ValidationError } from "@orpc/contract";

import {
  type ContractClientError,
  type ContractValidationIssue,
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

import { findDownstreamHttpError, type DownstreamHttpError } from "./preserveHttpError";
import { sanitizeIssue } from "./sanitizeIssue";

interface ErrorOptions {
  logger: { error(message: string, metadata: Record<string, unknown>): void };
  metrics?: { increment(name: string, value: number, tags?: Record<string, string>): void };
}

export async function mapCallError(parameters: {
  cause: unknown;
  errorMap: ErrorMap;
  options: ErrorOptions;
  procedure: string;
  route: Route;
  inputSchema: unknown;
  outputSchema: unknown;
}): Promise<ContractClientError> {
  const { cause, procedure } = parameters;
  const call = { procedure, cause };
  const requestValidation =
    cause instanceof ORPCError &&
    cause.code === "BAD_REQUEST" &&
    cause.cause instanceof ValidationError;
  const validationError = requestValidation ? cause.cause : cause;
  if (validationError instanceof ValidationError) {
    const schema = requestValidation ? parameters.inputSchema : parameters.outputSchema;
    return createValidationError({
      ...parameters,
      requestValidation,
      cause,
      issues: validationError.issues.map((issue) => sanitizeIssue(issue, schema)),
    });
  }
  if (cause instanceof ORPCError) {
    return createHttpError({ ...call, cause });
  }
  const httpError = findDownstreamHttpError(cause);
  const reason = toTransportReason(httpError?.cause ?? cause);
  if (reason !== undefined && (httpError === undefined || reason !== "network")) {
    return new ContractClientTransportError({ ...call, reason });
  }
  if (httpError !== undefined) {
    if (httpError.status >= 300 && httpError.status < 400) {
      return new ContractClientHttpError({
        ...call,
        downstreamStatus: httpError.status,
        headers: httpError.headers,
        body: undefined,
      });
    }
    return await validateHttpError({ ...parameters, httpError });
  }
  return new ContractClientUnexpectedError(call);
}

function createHttpError(parameters: {
  procedure: string;
  cause: ORPCError<string, unknown>;
}): ContractClientHttpError {
  const { cause } = parameters;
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
    ...parameters,
    downstreamStatus: cause.status,
    body: response === undefined ? data : response.body,
    headers: response === undefined ? undefined : response.headers,
  });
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

async function validateHttpError(
  parameters: Parameters<typeof mapCallError>[0] & { httpError: DownstreamHttpError },
): Promise<ContractClientError> {
  const { httpError, errorMap, procedure, cause } = parameters;
  if (httpError.fromBodyRead) {
    return createValidationError({
      ...parameters,
      status: httpError.status,
      requestValidation: false,
      issues: [{ path: "", code: "unparseable_body" }],
    });
  }
  const declaredSchemas = Object.entries(errorMap)
    .filter(([code, config]) =>
      config === undefined
        ? false
        : fallbackORPCErrorStatus(code, config.status) === httpError.status,
    )
    .map(([, config]) => config?.data ?? apiErrors);
  const schemas = declaredSchemas.length === 0 ? [apiErrors] : declaredSchemas;
  const results = await Promise.all(
    schemas.map(async (schema) => {
      const result = await schema["~standard"].validate(httpError.body);
      return { result, schema };
    }),
  );
  const issues: ContractValidationIssue[] = [];
  for (const { result, schema } of results) {
    if (result.issues === undefined) {
      return new ContractClientHttpError({
        procedure,
        cause,
        downstreamStatus: httpError.status,
        headers: httpError.headers,
        body: result.value,
      });
    }
    issues.push(...result.issues.map((issue) => sanitizeIssue(issue, schema)));
  }
  return createValidationError({
    ...parameters,
    status: httpError.status,
    requestValidation: false,
    issues,
  });
}

function createValidationError(parameters: {
  cause: unknown;
  options: ErrorOptions;
  procedure: string;
  route: Route;
  status?: number | undefined;
  issues: ContractValidationIssue[];
  requestValidation: boolean;
}): ContractClientRequestValidationError | ContractClientResponseValidationError {
  const { cause, options, procedure, route, issues, requestValidation, status } = parameters;
  const call = { procedure, cause };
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
      {
        ...tags,
        logContext: "ContractClient",
        issues,
        ...(requestValidation || status === undefined ? {} : { status }),
      },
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

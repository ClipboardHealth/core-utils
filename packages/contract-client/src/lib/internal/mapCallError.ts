import { apiErrors, getCustomErrorBodySchema } from "@clipboard-health/contract-core";
import { isDefined, isNil } from "@clipboard-health/util-ts";
import { fallbackORPCErrorStatus, ORPCError } from "@orpc/client";
import { type ErrorMap, type Route, ValidationError } from "@orpc/contract";

import {
  type ContractClientError,
  type ContractValidationIssue,
  ContractClientHttpError,
  ContractClientRequestValidationError,
  ContractClientResponseValidationError,
  ContractClientTransportError,
  ContractClientUndeclaredStatusError,
  ContractClientUnexpectedError,
} from "../contractClientError";
import { type ContractClientOptions } from "../createContractClient";
import {
  ORPC_CLIENT_ERROR_RESPONSE_VALIDATION_FAILURE_METRIC,
  ORPC_CLIENT_ERROR_RESPONSE_VALIDATION_FAILURE_LOG_MESSAGE,
  ORPC_CLIENT_UNDECLARED_ERROR_STATUS_METRIC,
  ORPC_CLIENT_UNDECLARED_ERROR_STATUS_LOG_MESSAGE,
  ORPC_CLIENT_REQUEST_VALIDATION_FAILURE_LOG_MESSAGE,
  ORPC_CLIENT_REQUEST_VALIDATION_FAILURE_METRIC,
  ORPC_CLIENT_RESPONSE_VALIDATION_FAILURE_LOG_MESSAGE,
  ORPC_CLIENT_RESPONSE_VALIDATION_FAILURE_METRIC,
} from "../telemetry";

import {
  findDownstreamHttpError,
  sanitizeResponseCause,
  type DownstreamHttpError,
} from "./preserveHttpError";
import { sanitizeIssue } from "./sanitizeIssue";

type ErrorOptions = Pick<ContractClientOptions, "logger" | "metrics">;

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
  const call = { procedure, cause: sanitizeResponseCause(cause) };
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
  const httpError = findDownstreamHttpError(cause);
  const reason = toTransportReason(httpError?.cause ?? cause);
  if (isDefined(reason)) {
    return new ContractClientTransportError({
      ...call,
      cause: httpError?.cause ?? call.cause,
      reason,
    });
  }
  if (isDefined(httpError)) {
    return await validateHttpError({ ...parameters, httpError });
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
    /fetch failed|failed to fetch|networkerror|network request failed|load failed|terminated/i.test(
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
  const { httpError, errorMap, procedure } = parameters;
  const declaredSchemas = Object.entries(errorMap)
    .filter(([code, config]) =>
      isNil(config) ? false : fallbackORPCErrorStatus(code, config.status) === httpError.status,
    )
    .map(([, config]) => config?.data ?? apiErrors);
  const isErrorStatus = httpError.status >= 400 && httpError.status < 600;
  if (isErrorStatus && declaredSchemas.length === 0) {
    const tags = { ...routeTags(parameters), status: String(httpError.status) };
    try {
      parameters.options.logger.warn(ORPC_CLIENT_UNDECLARED_ERROR_STATUS_LOG_MESSAGE, {
        ...tags,
        status: httpError.status,
        logContext: "ContractClient",
      });
    } catch {
      // Telemetry delivery must not change the failure returned to the caller.
    }
    try {
      parameters.options.metrics?.increment(ORPC_CLIENT_UNDECLARED_ERROR_STATUS_METRIC, 1, tags);
    } catch {
      // Metrics delivery must not prevent callers from handling the upstream status.
    }
    return new ContractClientUndeclaredStatusError({
      procedure,
      cause: undefined,
      downstreamStatus: httpError.status,
      headers: httpError.headers,
    });
  }
  const status = isErrorStatus ? httpError.status : undefined;
  if (httpError.fromBodyRead) {
    return createValidationError({
      ...parameters,
      status,
      headers: httpError.headers,
      requestValidation: false,
      issues: [{ path: "", code: "unparseable_body" }],
    });
  }
  const schemas = declaredSchemas.length === 0 ? [apiErrors] : declaredSchemas;
  // A schema that throws counts as not matching, so one bad refinement can't reject the call.
  const results = await Promise.allSettled(
    schemas.map(async (declaredSchema) => {
      const schema = getCustomErrorBodySchema({ schema: declaredSchema }) ?? declaredSchema;
      const result = await schema["~standard"].validate(httpError.body);
      return { result, schema };
    }),
  );
  const issues: ContractValidationIssue[] = [];
  for (const settled of results) {
    if (settled.status === "rejected") {
      issues.push({ path: "", code: "schema_validation_threw" });
      continue;
    }
    const { result, schema } = settled.value;
    if (result.issues === undefined) {
      return new ContractClientHttpError({
        procedure,
        cause: undefined,
        downstreamStatus: httpError.status,
        headers: httpError.headers,
        body: result.value,
      });
    }
    issues.push(...result.issues.map((issue) => sanitizeIssue(issue, schema)));
  }
  return createValidationError({
    ...parameters,
    status,
    headers: httpError.headers,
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
  headers?: unknown;
  requestValidation: boolean;
}): ContractClientRequestValidationError | ContractClientResponseValidationError {
  const { cause, options, procedure, issues, requestValidation, status } = parameters;
  const call = { procedure, cause: requestValidation ? cause : undefined };
  const tags = {
    ...routeTags(parameters),
    ...(isNil(status) ? {} : { status: String(status) }),
  };
  const error = requestValidation
    ? new ContractClientRequestValidationError({ ...call, issues })
    : new ContractClientResponseValidationError({
        ...call,
        issues,
        downstreamStatus: status,
        headers: parameters.headers,
      });
  // Telemetry must not turn a failed call into a rejected promise.
  try {
    options.logger.error(
      requestValidation
        ? ORPC_CLIENT_REQUEST_VALIDATION_FAILURE_LOG_MESSAGE
        : isNil(status)
          ? ORPC_CLIENT_RESPONSE_VALIDATION_FAILURE_LOG_MESSAGE
          : ORPC_CLIENT_ERROR_RESPONSE_VALIDATION_FAILURE_LOG_MESSAGE,
      {
        ...tags,
        logContext: "ContractClient",
        issues,
        ...(requestValidation || isNil(status) ? {} : { status }),
      },
    );
  } catch {
    // The validation error remains available to the caller when its logger fails.
  }
  try {
    options.metrics?.increment(
      requestValidation
        ? ORPC_CLIENT_REQUEST_VALIDATION_FAILURE_METRIC
        : isNil(status)
          ? ORPC_CLIENT_RESPONSE_VALIDATION_FAILURE_METRIC
          : ORPC_CLIENT_ERROR_RESPONSE_VALIDATION_FAILURE_METRIC,
      1,
      tags,
    );
  } catch {
    // Metrics delivery must not prevent callers from handling the validation error.
  }
  return error;
}

function routeTags({ procedure, route }: { procedure: string; route: Route }) {
  return {
    procedure,
    ...(isNil(route.method) ? {} : { method: route.method }),
    ...(isNil(route.path) ? {} : { path: route.path }),
  };
}

const MAX_CAUSE_DEPTH = 3;

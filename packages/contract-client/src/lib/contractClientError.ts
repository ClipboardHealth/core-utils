import { type apiErrors, type CustomErrorBodySchema } from "@clipboard-health/contract-core";
import { ERROR_CODES, ServiceError } from "@clipboard-health/util-ts";
import { type COMMON_ORPC_ERROR_DEFS } from "@orpc/client";
import { type AnySchema, type ErrorMap, type InferSchemaOutput } from "@orpc/contract";
import { type z } from "zod";

export interface ContractValidationIssue {
  path: string;
  code?: string;
}

interface CallErrorParameters {
  procedure: string;
  cause: unknown;
}

export class ContractClientHttpError<
  TBody = unknown,
  TStatus extends number = number,
> extends ServiceError {
  public readonly _tag = "http";
  public readonly downstreamStatus: TStatus;
  public readonly body: TBody;
  public readonly headers: unknown;

  public constructor(
    parameters: CallErrorParameters & {
      downstreamStatus: TStatus;
      body: TBody;
      headers?: unknown;
    },
  ) {
    const { procedure, downstreamStatus, cause, body, headers } = parameters;
    super({
      issues: [
        {
          code: httpErrorCode(downstreamStatus),
          message: `${procedure} responded with ${downstreamStatus}`,
        },
      ],
      cause,
    });
    this.downstreamStatus = downstreamStatus;
    this.body = body;
    this.headers = headers;
  }
}

export class ContractClientRequestValidationError extends ServiceError {
  public readonly _tag = "requestValidation";
  public readonly validationIssues: ContractValidationIssue[];

  public constructor(parameters: CallErrorParameters & { issues: ContractValidationIssue[] }) {
    const { procedure, cause, issues } = parameters;
    super({
      issues: [
        {
          code: ERROR_CODES.internal,
          message: `${procedure} request failed contract validation`,
        },
      ],
      cause,
    });
    this.validationIssues = issues;
  }
}

export class ContractClientResponseValidationError extends ServiceError {
  public readonly _tag = "responseValidation";
  public readonly validationIssues: ContractValidationIssue[];
  public readonly downstreamStatus: number | undefined;
  public readonly headers: unknown;

  public constructor(
    parameters: CallErrorParameters & {
      issues: ContractValidationIssue[];
      downstreamStatus?: number | undefined;
      headers?: unknown;
    },
  ) {
    const { procedure, cause, issues } = parameters;
    super({
      issues: [
        {
          code: ERROR_CODES.internal,
          message: `${procedure} response failed contract validation`,
        },
      ],
      cause,
    });
    this.validationIssues = issues;
    this.downstreamStatus = parameters.downstreamStatus;
    this.headers = parameters.headers;
  }
}

export class ContractClientUndeclaredStatusError extends ServiceError {
  public readonly _tag = "undeclaredStatus";
  public readonly downstreamStatus: number;
  public readonly headers: unknown;

  public constructor(
    parameters: CallErrorParameters & { downstreamStatus: number; headers?: unknown },
  ) {
    const { procedure, cause, downstreamStatus, headers } = parameters;
    super({
      issues: [
        {
          code: httpErrorCode(downstreamStatus),
          message: `${procedure} responded with undeclared status ${downstreamStatus}`,
        },
      ],
      cause,
    });
    this.downstreamStatus = downstreamStatus;
    this.headers = headers;
  }
}

export function isContractClientUndeclaredStatusError(
  error: unknown,
): error is ContractClientUndeclaredStatusError {
  return error instanceof ContractClientUndeclaredStatusError;
}

export class ContractClientTransportError extends ServiceError {
  public readonly _tag = "transport";
  public readonly reason: "timeout" | "aborted" | "network";

  public constructor(
    parameters: CallErrorParameters & { reason: "timeout" | "aborted" | "network" },
  ) {
    const { procedure, cause, reason } = parameters;
    super({
      issues: [{ code: ERROR_CODES.internal, message: `${procedure} failed due to ${reason}` }],
      cause,
    });
    this.reason = reason;
  }
}

export class ContractClientUnexpectedError extends ServiceError {
  public readonly _tag = "unexpected";

  public constructor(parameters: CallErrorParameters) {
    const { procedure, cause } = parameters;
    super({
      issues: [{ code: ERROR_CODES.internal, message: `${procedure} failed unexpectedly` }],
      cause,
    });
  }
}

type ErrorBodyFromSchema<TSchema> = TSchema extends AnySchema
  ? TSchema extends CustomErrorBodySchema<infer TBodySchema>
    ? z.output<TBodySchema>
    : InferSchemaOutput<TSchema>
  : InferSchemaOutput<typeof apiErrors>;

type ErrorBody<TConfig> = "data" extends keyof TConfig
  ? ErrorBodyFromSchema<TConfig["data"]>
  : InferSchemaOutput<typeof apiErrors>;

type DefaultErrorStatus<TKey> = TKey extends keyof typeof COMMON_ORPC_ERROR_DEFS
  ? (typeof COMMON_ORPC_ERROR_DEFS)[TKey]["status"]
  : 500;

type ErrorStatusFromConfig<TKey, TStatus> = TStatus extends number
  ? TStatus
  : DefaultErrorStatus<TKey>;

type ErrorStatus<TKey, TConfig> = "status" extends keyof TConfig
  ? ErrorStatusFromConfig<TKey, TConfig["status"]>
  : DefaultErrorStatus<TKey>;

type DeclaredHttpErrorFromConfig<TKey, TConfig> = TConfig extends undefined
  ? never
  : ContractClientHttpError<ErrorBody<TConfig>, ErrorStatus<TKey, TConfig>>;

// Distributes over a union of error maps, whose shared `keyof` would otherwise be `never`.
export type DeclaredHttpError<TErrorMap extends ErrorMap> = TErrorMap extends ErrorMap
  ? string extends keyof TErrorMap
    ? ContractClientHttpError
    : {
        [K in keyof TErrorMap]-?: DeclaredHttpErrorFromConfig<K, TErrorMap[K]>;
      }[keyof TErrorMap]
  : never;

export type ContractClientError<TErrorMap extends ErrorMap = ErrorMap> =
  | DeclaredHttpError<TErrorMap>
  | ContractClientRequestValidationError
  | ContractClientResponseValidationError
  | ContractClientUndeclaredStatusError
  | ContractClientTransportError
  | ContractClientUnexpectedError;

function httpErrorCode(status: number): (typeof ERROR_CODES)[keyof typeof ERROR_CODES] {
  switch (status) {
    case 400:
      return ERROR_CODES.badRequest;
    case 401:
      return ERROR_CODES.unauthorized;
    case 403:
      return ERROR_CODES.forbidden;
    case 404:
      return ERROR_CODES.notFound;
    case 409:
      return ERROR_CODES.conflict;
    case 422:
      return ERROR_CODES.unprocessableEntity;
    case 429:
      return ERROR_CODES.tooManyRequests;
    default:
      return ERROR_CODES.internal;
  }
}

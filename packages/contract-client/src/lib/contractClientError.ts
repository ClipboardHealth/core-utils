import { ERROR_CODES, ServiceError } from "@clipboard-health/util-ts";

export interface ContractValidationIssue {
  path: string;
  code?: string;
}

interface CallErrorParameters {
  target: string;
  procedure: string;
  cause: unknown;
}

export class ContractClientHttpError extends ServiceError {
  public readonly _tag = "http";
  public readonly downstreamStatus: number;
  public readonly body: unknown;
  public readonly headers: unknown;

  public constructor(
    parameters: CallErrorParameters & {
      downstreamStatus: number;
      body: unknown;
      headers?: unknown;
    },
  ) {
    const { target, procedure, downstreamStatus, cause, body, headers } = parameters;
    super({
      issues: [
        {
          code: httpErrorCode(downstreamStatus),
          message: `${target} ${procedure} responded with ${downstreamStatus}`,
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
    const { target, procedure, cause, issues } = parameters;
    super({
      issues: [
        {
          code: ERROR_CODES.internal,
          message: `${target} ${procedure} request failed contract validation`,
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

  public constructor(parameters: CallErrorParameters & { issues: ContractValidationIssue[] }) {
    const { target, procedure, cause, issues } = parameters;
    super({
      issues: [
        {
          code: ERROR_CODES.internal,
          message: `${target} ${procedure} response failed contract validation`,
        },
      ],
      cause,
    });
    this.validationIssues = issues;
  }
}

export class ContractClientTransportError extends ServiceError {
  public readonly _tag = "transport";
  public readonly reason: "timeout" | "aborted" | "network";

  public constructor(
    parameters: CallErrorParameters & { reason: "timeout" | "aborted" | "network" },
  ) {
    const { target, procedure, cause, reason } = parameters;
    super({
      issues: [
        { code: ERROR_CODES.internal, message: `${target} ${procedure} failed due to ${reason}` },
      ],
      cause,
    });
    this.reason = reason;
  }
}

export class ContractClientUnexpectedError extends ServiceError {
  public readonly _tag = "unexpected";

  public constructor(parameters: CallErrorParameters) {
    const { target, procedure, cause } = parameters;
    super({
      issues: [
        { code: ERROR_CODES.internal, message: `${target} ${procedure} failed unexpectedly` },
      ],
      cause,
    });
  }
}

export type ContractClientError =
  | ContractClientHttpError
  | ContractClientRequestValidationError
  | ContractClientResponseValidationError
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

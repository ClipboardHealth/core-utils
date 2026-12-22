# @clipboard-health/contract-client <!-- omit from toc -->

Typed clients for Clipboard service contracts. `createContractClient` preserves an oRPC contract's nested routers, input types, call options and parsed output types, returning every call failure as a tagged `ServiceError` inside a `ServiceResult`. Request and response contract validation emit consistent, sanitized logs and optional metrics. The package works in browser bundles and CommonJS on Node 24 with synchronous ESM support.

## Table of contents <!-- omit from toc -->

- [Install](#install)
- [Usage](#usage)
- [How it works](#how-it-works)
- [Errors](#errors)
- [Telemetry](#telemetry)
- [Caller responsibilities](#caller-responsibilities)
- [Local development commands](#local-development-commands)

## Install

```bash
npm install @clipboard-health/contract-client @clipboard-health/contract-core@^5 @clipboard-health/util-ts@^6 @orpc/client@^1.17.3 @orpc/contract@^1.17.3 @orpc/openapi-client@^1.17.3 'zod@^3.25.76 || ^4.6.7'
```

## Usage

Use a service's shared contract to construct a client. The options are required `url` and `logger`, and optional `headers`, `metrics`, `validateRequest` and `link`. Request validation defaults to `true`; set `validateRequest: false` to disable it. Response validation always runs. `headers` supports asynchronous authentication, `url` accepts the same values as `OpenAPILink`, and `link` accepts caller-owned `plugins`, `interceptors` and `adapterInterceptors`. Call options preserve oRPC's `signal`, `context` and `lastEventId` types; optional inputs stay optional.

<embedex source="packages/contract-client/examples/usage.ts">

```ts
import { createContractClient } from "@clipboard-health/contract-client";
import { isFailure, matchServiceResult } from "@clipboard-health/util-ts";
import { oc } from "@orpc/contract";
import { z } from "zod/v3";

const workerProfilesContract = {
  getWorkerProfiles: oc
    .errors({ NOT_FOUND: {} })
    .route({ method: "GET", path: "/s2s/workers", inputStructure: "detailed" })
    .input(z.object({ query: z.object({ workerIds: z.array(z.string()) }) }))
    .output(z.array(z.object({ id: z.string(), createdAt: z.coerce.date() }))),
};

export async function loadWorkerProfiles(parameters: {
  url: string;
  getToken: () => Promise<string>;
  logger: {
    error(message: string, metadata: Record<string, unknown>): void;
    warn(message: string, metadata: Record<string, unknown>): void;
  };
  metrics: { increment(name: string, value: number, tags?: Record<string, string>): void };
}): Promise<string> {
  const { url, getToken, logger, metrics } = parameters;
  const client = createContractClient(workerProfilesContract, {
    url,
    headers: async () => ({ authorization: await getToken() }),
    logger,
    metrics,
  });
  const result = await client.getWorkerProfiles(
    { query: { workerIds: ["worker-123"] } },
    { signal: AbortSignal.timeout(3000) },
  );

  if (isFailure(result) && result.error._tag === "http" && result.error.downstreamStatus === 404) {
    return "No worker profiles found";
  }

  return matchServiceResult(result, {
    onSuccess: (profiles) => `Loaded ${profiles.length} worker profiles`,
    onError: {
      http: (error) => `Backend responded with ${error.downstreamStatus}`,
      undeclaredStatus: (error) =>
        `Backend responded with undeclared status ${error.downstreamStatus}`,
      requestValidation: () => "The request does not match the contract",
      responseValidation: () => "The response does not match the contract",
      transport: (error) => `Backend call failed due to ${error.reason}`,
      unexpected: () => "Backend call failed unexpectedly",
    },
  });
}
```

</embedex>

## How it works

Each procedure is bound to its full contract path on one shared link, including procedure names such as `toString` that overlap oRPC proxy properties. The caller's context reaches oRPC with the same object identity, so inherited properties and caller interceptor writes remain visible. Successful 2xx/3xx responses pass through oRPC decoding and `ResponseValidationPlugin`, returning the parsed output directly in `success(output)`.

For 4xx/5xx responses, the package captures the real status, headers and already-deserialized error body. It validates that body against every declared error data schema whose status matches, using oRPC's status defaults. A matching declaration without a data schema uses `apiErrors` from `@clipboard-health/contract-core`. A `customError` declaration validates its bare body schema. If any candidate matches, the call fails with its parsed body, status and headers. A declared status with a mismatched body produces a response-validation failure preserving that status. An undeclared status produces a failure containing only status and headers, with no body property.

A lazy body wrapper preserves response facts when a body cannot be read or parsed, without cloning or reading the response twice. Caller interceptor errors retain their own causes and cannot acquire another response's body or headers.

## Errors

All six error classes extend `ServiceError`; `ContractClientError<TErrorMap = ErrorMap>` is their discriminated union. Branch on `_tag` or use `matchServiceResult` for exhaustive handling. The generic parameter is the procedure's error map. `DeclaredHttpError<TErrorMap>` creates an HTTP error member for each declared status, relating its `downstreamStatus` to its parsed `body`. A procedure with no declared errors has no `http` member.

`ContractClientHttpError<TBody = unknown, TStatus extends number = number>` retains its body-first generic parameter and adds an optional status parameter. `ContractClientError` now accepts an error map instead of a body type. HTTP and response-validation failures omit internal response causes, including decoded bodies, validation inputs and parser diagnostics. A matched HTTP error exposes only its schema-parsed `body`. Original transport, request-validation and caller interceptor causes remain available as `unknown`. Interceptor errors keep their class and context, with internal HTTP and response-validation errors removed from the `cause` chain, own data properties (such as `AggregateError.errors`), arrays and plain objects, at any depth and including cycles. Accessor properties, class instances other than `Error` (such as `Map`, `Set` or custom classes), prototype-held data and closures are kept unchanged and not inspected; an interceptor that stores the original error there is responsible for not exposing it. Construction errors, such as invalid contracts, may throw. Use `instanceof` for error classes; `isContractClientUndeclaredStatusError` is also exported.

For status narrowing, preserve explicit status literals in the shared contract with `status: 422 as const` or an `as const` error map. Known oRPC error codes without an explicit status infer their default literal status; other codes default to 500. A declaration whose status is already widened to `number` cannot narrow its body by status. This includes the current contract-core `customError` helper: retain the literal with `{ ...customError({ status: 422, body: schema }), status: 422 as const }` when needed. Multiple declarations sharing one status narrow to the union of their bodies.

Optional error-map fields include both runtime possibilities: `status?: 422` includes 422 and the error code's default status, and `data?: typeof schema` includes the schema's parsed output and `apiErrors`. An optional declaration contributes its HTTP error type when present; an absent declaration produces `undeclaredStatus` at runtime.

| `_tag`               | Class                                   | Detection and fields                                                                                                                                                                                                                                                                                                                                                |
| -------------------- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `http`               | `ContractClientHttpError`               | Declared 4xx/5xx with a matching body. `body` is parsed output; `downstreamStatus` and `headers` preserve response facts. Only declarations without a data schema use `apiErrors`.                                                                                                                                                                                  |
| `requestValidation`  | `ContractClientRequestValidationError`  | Invalid request; no request is sent. `validationIssues` contains sanitized paths and codes.                                                                                                                                                                                                                                                                         |
| `responseValidation` | `ContractClientResponseValidationError` | Invalid success body or declared error body. `downstreamStatus` is undefined for 2xx/3xx and the upstream status for declared 4xx/5xx. `headers` is available when captured. No body property. Unparseable bodies use `{ path: "", code: "unparseable_body" }`; error validators and output schemas that throw use `{ path: "", code: "schema_validation_threw" }`. |
| `undeclaredStatus`   | `ContractClientUndeclaredStatusError`   | Undeclared 4xx/5xx status. Exposes `downstreamStatus` and `headers`, with no body property.                                                                                                                                                                                                                                                                         |
| `transport`          | `ContractClientTransportError`          | Timeout, abort or recognized fetch network failure, including interrupted body reads at any status. `reason` is `timeout`, `aborted` or `network`.                                                                                                                                                                                                                  |
| `unexpected`         | `ContractClientUnexpectedError`         | Other rejections, including caller interceptor errors and caller-thrown `ORPCError`s.                                                                                                                                                                                                                                                                               |

`ServiceError.issues` retains its service-code and array-path shape. Validation errors expose the sanitized dotted-path details separately as `validationIssues: ContractValidationIssue[]`. Validation, transport and unexpected errors have `internal` service issues and status 500. HTTP statuses 400, 401, 403, 404, 409, 422 and 429 map to the corresponding service code; other statuses map to `internal` while preserving `downstreamStatus`.

## Telemetry

Request validation failures and 2xx/3xx response-validation failures retain their existing error logs and metrics. Declared 4xx/5xx body mismatches emit a separate error log and metric; undeclared statuses emit a warn log and ratchet metric. Matched declared errors, transport failures and unexpected failures produce no package telemetry. `logger.error(message, metadata)` and `logger.warn(message, metadata)` are required; `metrics.increment(name, value, tags)` is optional and accepts a `hot-shots` StatsD instance or dd-trace's `tracer.dogstatsd` directly. Telemetry delivery exceptions do not reject the client call.

| Failure                            | Log level and message                                          | Metric                                          |
| ---------------------------------- | -------------------------------------------------------------- | ----------------------------------------------- |
| Request validation                 | error: `oRPC client request contract validation failed`        | `orpc.client.request_validation.failure`        |
| 2xx/3xx response validation        | error: `oRPC client response contract validation failed`       | `orpc.client.response_validation.failure`       |
| Declared error response validation | error: `oRPC client error response contract validation failed` | `orpc.client.error_response_validation.failure` |
| Undeclared error status            | warn: `oRPC client received an undeclared error status`        | `orpc.client.undeclared_error_status`           |

Each log message and metric is exported with the corresponding `ORPC_CLIENT_*_LOG_MESSAGE` and `ORPC_CLIENT_*_METRIC` names, including `ORPC_CLIENT_ERROR_RESPONSE_VALIDATION_FAILURE_*` and `ORPC_CLIENT_UNDECLARED_ERROR_STATUS_*`.

Metric tags and log metadata contain the dotted `procedure` within the supplied contract, and the route's `method` and `path` template when defined. Undefined route tags are omitted. Declared error-validation and undeclared-status telemetry also include the upstream `status`: a number in log metadata and a string in metric tags. Success-validation telemetry omits status. Logs also contain `logContext: "ContractClient"`; validation logs include `issues`, each with a dotted `path` and a `code` only when it is a string.

The client recognizes Zod v3 and Zod v4 (classic and mini) across module instances. Paths retain declared object keys and array or tuple indices. Dynamic keys, symbols and unknown segments become `*`. If one branch or pipeline stage treats a segment as a dynamic key, it stays masked even when another treats it as an array index or declared field. For example, a record with an invalid `name` field in one entry produces `*.name`. Unrecognized schemas, including non-Zod schemas, produce only `*` segments. Sanitization shares a budget of 1024 schema expansions and steps across each issue path; when exhausted, the current segment and all remaining segments become `*`. Returned `validationIssues` use the same sanitization. Input, output, headers, resolved URLs, issue messages and received values are never logged.

A logger that takes one object, such as NestJS's `Logger` with object messages, needs a one-line adapter:

```ts
logger: {
  error: (message, metadata) => this.logger.error({ message, ...metadata }),
  warn: (message, metadata) => this.logger.warn({ message, ...metadata }),
},
```

## Caller responsibilities

Retries, exact success-status pinning and handling parsed downstream error codes belong to callers. Use `downstreamStatus` to distinguish statuses such as 409 and 422 even when they share the JSON:API error shape. Declare each expected error status, and add a status-specific data schema when its body differs from `apiErrors`. Handle `undeclaredStatus` explicitly and use its telemetry to ratchet missing declarations. Response validation always runs on decoded success and error bodies; callers cannot disable it. Add retry policies through caller-owned interceptors or handle the returned errors. The package does not retry failed calls.

## Local development commands

See [`package.json`](./package.json) `scripts` for a list of commands.

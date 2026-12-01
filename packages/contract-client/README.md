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
npm install @clipboard-health/contract-client @clipboard-health/util-ts @orpc/client @orpc/contract @orpc/openapi-client zod@^3
```

## Usage

Use a service's shared contract to construct a client. The options are required `url` and `logger`, and optional `headers`, `metrics`, `validateRequest` and `link`. Request validation defaults to `true`; set `validateRequest: false` to disable it. Response validation always runs. `headers` supports asynchronous authentication, `url` accepts the same values as `OpenAPILink`, and `link` accepts caller-owned `plugins`, `interceptors` and `adapterInterceptors`. Call options preserve oRPC's `signal`, `context` and `lastEventId` types; optional inputs stay optional.

<embedex source="packages/contract-client/examples/usage.ts">

```ts
import { createContractClient } from "@clipboard-health/contract-client";
import { isFailure, matchServiceResult } from "@clipboard-health/util-ts";
import { oc } from "@orpc/contract";
import { z } from "zod";

const workerProfilesContract = {
  getWorkerProfiles: oc
    .route({ method: "GET", path: "/s2s/workers", inputStructure: "detailed" })
    .input(z.object({ query: z.object({ workerIds: z.array(z.string()) }) }))
    .output(z.array(z.object({ id: z.string(), createdAt: z.coerce.date() }))),
};

export async function loadWorkerProfiles(parameters: {
  url: string;
  getToken: () => Promise<string>;
  logger: { error(message: string, metadata: Record<string, unknown>): void };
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

The caller's context reaches oRPC with the same object identity, so inherited properties and caller interceptor writes remain visible. The package uses oRPC's error-body decoder hook to attach the real HTTP status, headers and already-deserialized body to an internal error. HTTP errors use these transport facts even when a declared oRPC error contains a different status. Their body is the contract-parsed declared error data when it matches the error schema, the raw error data when it does not match, or the decoded HTTP body for a non-oRPC response. Received 3xx responses return an HTTP failure without reading their body. A lazy body wrapper preserves HTTP facts when a non-2xx body cannot be read or parsed, without cloning or reading the response twice. Successful 2xx responses continue through oRPC decoding and contract validation. A caller interceptor that replaces an HTTP error with its own error produces an unexpected failure.

## Errors

All five error classes extend `ServiceError`; `ContractClientError` is their discriminated union. Branch on `_tag` or use `matchServiceResult` for exhaustive handling. Original causes are preserved without conversion. Construction errors, such as invalid contracts, may throw.

| `_tag`               | Class                                   | Detection and fields                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| -------------------- | --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `http`               | `ContractClientHttpError`               | A downstream HTTP failure, including a non-2xx response whose body cannot be read or parsed. `downstreamStatus` preserves the real status. `body` contains the decoded HTTP body for a non-oRPC response, or declared error data parsed by the contract when it matches and raw data when it does not match. It is undefined when the body cannot be read or parsed; the read failure is in `cause`. `headers` contains the real response headers, including on declared oRPC errors. Received 3xx responses fail without reading their body, so their `body` is undefined. |
| `requestValidation`  | `ContractClientRequestValidationError`  | `BAD_REQUEST` with a `ValidationError` cause; no request is sent. `validationIssues` contains sanitized dotted paths (`*` for dynamic or unverified segments) and optional string codes.                                                                                                                                                                                                                                                                                                                                                                                    |
| `responseValidation` | `ContractClientResponseValidationError` | An unwrapped `ValidationError` from response validation. `validationIssues` contains sanitized dotted paths (`*` for dynamic or unverified segments) and optional string codes.                                                                                                                                                                                                                                                                                                                                                                                             |
| `transport`          | `ContractClientTransportError`          | A direct or wrapped `TimeoutError` (such as `AbortSignal.timeout`) has `reason: "timeout"`, a direct or wrapped `AbortError` from caller cancellation has `reason: "aborted"`, and a fetch network `TypeError` has `reason: "network"`. The original error, including its nested network cause, is available as `cause`.                                                                                                                                                                                                                                                    |
| `unexpected`         | `ContractClientUnexpectedError`         | Any other rejection, including caller interceptor errors and undecodable 2xx response bodies. `cause` is the original value.                                                                                                                                                                                                                                                                                                                                                                                                                                                |

`ServiceError.issues` retains its service-code and array-path shape. Validation errors expose the sanitized dotted-path details separately as `validationIssues: ContractValidationIssue[]`. Validation, transport and unexpected errors have `internal` service issues and status 500. HTTP statuses 400, 401, 403, 404, 409, 422 and 429 map to the corresponding service code; other statuses map to `internal` while preserving `downstreamStatus`.

## Telemetry

Only contract validation failures produce package telemetry. HTTP failures, including unreadable non-2xx bodies, transport failures and unexpected failures produce no package logs or metrics. `logger.error(message, metadata)` is required; `metrics.increment(name, value, tags)` is optional and accepts a `hot-shots` StatsD instance or dd-trace's `tracer.dogstatsd` directly. A telemetry delivery exception does not reject the client call.

| Failure             | Log message                                       | Metric                                    |
| ------------------- | ------------------------------------------------- | ----------------------------------------- |
| Request validation  | `oRPC client request contract validation failed`  | `orpc.client.request_validation.failure`  |
| Response validation | `oRPC client response contract validation failed` | `orpc.client.response_validation.failure` |

The metric names and log messages are exported as `ORPC_CLIENT_REQUEST_VALIDATION_FAILURE_METRIC`, `ORPC_CLIENT_RESPONSE_VALIDATION_FAILURE_METRIC`, `ORPC_CLIENT_REQUEST_VALIDATION_FAILURE_LOG_MESSAGE` and `ORPC_CLIENT_RESPONSE_VALIDATION_FAILURE_LOG_MESSAGE`.

Metric tags and log metadata contain the dotted `procedure` within the supplied contract, and the route's `method` and `path` template when defined. Undefined route tags are omitted. Logs also contain `logContext: "ContractClient"` and `issues`, each with a dotted `path` and a `code` only when it is a string. Paths retain object-schema keys and array or tuple indices that the schema verifies; dynamic keys (such as record, map, set, catchall and passthrough keys) and every other segment become `*`, so a non-Zod schema logs only `*` segments. Returned `validationIssues` use the same sanitization. Input, output, headers, resolved URLs, issue messages and received values are never logged.

A logger that takes one object, such as NestJS's `Logger` with object messages, needs a one-line adapter:

```ts
logger: { error: (message, metadata) => this.logger.error({ message, ...metadata }) },
```

## Caller responsibilities

Retries, exact success-status pinning and downstream error-code handling belong to callers. Add those policies through caller-owned interceptors or handle the returned errors. The package does not retry failed calls.

## Local development commands

See [`package.json`](./package.json) `scripts` for a list of commands.

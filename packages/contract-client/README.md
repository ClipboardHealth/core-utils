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

Each procedure is bound to its full contract path on one shared link, including procedure names such as `toString` that overlap oRPC proxy properties. The caller's context reaches oRPC with the same object identity, so inherited properties and caller interceptor writes remain visible. The package captures the real HTTP status, headers and already-deserialized error body in an internal error. The procedure wrapper validates that body against every declared error data schema whose status matches the response, using oRPC's status defaults. A matching declaration without a data schema uses `apiErrors` from `@clipboard-health/contract-core`; the same schema applies when no status matches. If any candidate matches, the HTTP failure contains its parsed output, the real status and headers. Otherwise the call returns a response-validation failure.

Received 3xx responses return an HTTP failure and cancel their body without parsing it. The call doesn't wait for cancellation, and a failed cancellation doesn't change the HTTP failure. The package's adapter interceptor wraps caller adapter interceptors, so callers see the raw response before the package cancels it. A lazy body wrapper preserves response facts when a body cannot be read or parsed, without cloning or reading the response twice. Successful 2xx responses continue through oRPC decoding and `ResponseValidationPlugin`. Caller interceptor errors retain their own causes and cannot acquire another response's body or headers.

## Errors

All five error classes extend `ServiceError`; `ContractClientError` is their discriminated union. Branch on `_tag` or use `matchServiceResult` for exhaustive handling. For each procedure, the HTTP error's `body` is a plain union of its declared error data schemas' parsed output types, the parsed output of `apiErrors`, and `undefined`. Declarations without a data schema contribute no additional type. A procedure without declared errors gets only the `apiErrors` output type and `undefined`. The union does not narrow by `downstreamStatus`. A contract-core `customError` declaration is validated by its bare body schema, and `body` is that schema's parsed output.

`ContractClientHttpError<TBody = unknown>` and `ContractClientError<TBody = unknown>` accept a body type; their defaults preserve existing standalone usages. Original causes are preserved without conversion. Construction errors, such as invalid contracts, may throw.

| `_tag`               | Class                                   | Detection and fields                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| -------------------- | --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `http`               | `ContractClientHttpError`               | An HTTP error whose decoded body matches a declared error data schema for its status, or the fallback JSON:API `apiErrors` schema. `body` contains parsed output; `downstreamStatus` and `headers` preserve the response facts. Received 3xx responses fail without reading their body, so their `body` is undefined.                                                                                                                                                                    |
| `requestValidation`  | `ContractClientRequestValidationError`  | `BAD_REQUEST` with a `ValidationError` cause; no request is sent. `validationIssues` contains sanitized dotted paths (`*` for dynamic or unverified segments) and optional string codes.                                                                                                                                                                                                                                                                                                 |
| `responseValidation` | `ContractClientResponseValidationError` | A success or error body fails its response schema, or cannot be read or parsed for a reason other than a recognized transport failure. `validationIssues` contains sanitized dotted paths and optional string codes. Unreadable or unparseable bodies use the package-defined issue `{ path: "", code: "unparseable_body" }`. An error schema whose validator throws counts as not matching; when no other schema matches, its issue is `{ path: "", code: "schema_validation_threw" }`. |
| `transport`          | `ContractClientTransportError`          | A direct or wrapped `TimeoutError` has `reason: "timeout"`, an `AbortError` has `reason: "aborted"`, and a fetch network `TypeError` has `reason: "network"`. Network failures during body reads, including undici's `TypeError("terminated")`, also return transport failures at any HTTP status, as do body-read timeouts and aborts. The original error is preserved as `cause`.                                                                                                      |
| `unexpected`         | `ContractClientUnexpectedError`         | Any other rejection, including caller interceptor errors and `ORPCError`s a caller throws, whose data the contract never validated. `cause` is the original value.                                                                                                                                                                                                                                                                                                                       |

`ServiceError.issues` retains its service-code and array-path shape. Validation errors expose the sanitized dotted-path details separately as `validationIssues: ContractValidationIssue[]`. Validation, transport and unexpected errors have `internal` service issues and status 500. HTTP statuses 400, 401, 403, 404, 409, 422 and 429 map to the corresponding service code; other statuses map to `internal` while preserving `downstreamStatus`.

## Telemetry

Response schema failures and unreadable or unparseable bodies produce the same response-validation log and metric, for both successful and error HTTP statuses, except when a recognized transport failure interrupts the read. Request validation failures also produce package telemetry. Validated HTTP failures, redirects, transport failures and unexpected failures produce no package logs or metrics. `logger.error(message, metadata)` is required; `metrics.increment(name, value, tags)` is optional and accepts a `hot-shots` StatsD instance or dd-trace's `tracer.dogstatsd` directly. A telemetry delivery exception does not reject the client call.

| Failure             | Log message                                       | Metric                                    |
| ------------------- | ------------------------------------------------- | ----------------------------------------- |
| Request validation  | `oRPC client request contract validation failed`  | `orpc.client.request_validation.failure`  |
| Response validation | `oRPC client response contract validation failed` | `orpc.client.response_validation.failure` |

The metric names and log messages are exported as `ORPC_CLIENT_REQUEST_VALIDATION_FAILURE_METRIC`, `ORPC_CLIENT_RESPONSE_VALIDATION_FAILURE_METRIC`, `ORPC_CLIENT_REQUEST_VALIDATION_FAILURE_LOG_MESSAGE` and `ORPC_CLIENT_RESPONSE_VALIDATION_FAILURE_LOG_MESSAGE`.

Metric tags and log metadata contain the dotted `procedure` within the supplied contract, and the route's `method` and `path` template when defined. Undefined route tags are omitted. Response-validation logs also include the HTTP `status` when available; status is never a metric tag. Logs also contain `logContext: "ContractClient"` and `issues`, each with a dotted `path` and a `code` only when it is a string. Paths retain object-schema keys and array or tuple indices that the schema verifies; dynamic keys (such as record, map, set, catchall and passthrough keys) and every other segment become `*`, so an unrecognized schema (including Zod v4 and non-Zod schemas) logs only `*` segments. Zod v3 schemas are recognized across module instances by their Standard Schema vendor (`zod`) and first-party `_def.typeName`. Verified object keys inside dynamic containers survive (for example, a set element can produce `*.name`). Sanitization shares a budget of 1024 schema expansions and steps across each issue path; when exhausted, the current segment and all remaining segments become `*`. Returned `validationIssues` use the same sanitization. Input, output, headers, resolved URLs, issue messages and received values are never logged.

A logger that takes one object, such as NestJS's `Logger` with object messages, needs a one-line adapter:

```ts
logger: { error: (message, metadata) => this.logger.error({ message, ...metadata }) },
```

## Caller responsibilities

Retries, exact success-status pinning and handling parsed downstream error codes belong to callers. Use `downstreamStatus` to distinguish statuses such as 409 and 422 even when they share the JSON:API error shape. Declare a status-specific error data schema when its body differs from `apiErrors`. Response validation always runs on decoded success and error bodies; callers cannot disable it. Add retry policies through caller-owned interceptors or handle the returned errors. The package does not retry failed calls.

## Local development commands

See [`package.json`](./package.json) `scripts` for a list of commands.

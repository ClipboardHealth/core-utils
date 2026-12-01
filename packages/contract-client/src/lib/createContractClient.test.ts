import { apiErrors, type CustomErrorResponse, customError } from "@clipboard-health/contract-core";
import {
  isFailure,
  matchServiceResult,
  type ServiceResult,
  success,
} from "@clipboard-health/util-ts";
import { ORPCError } from "@orpc/client";
import { type ContractRouterClient, oc, ValidationError } from "@orpc/contract";
import { RequestValidationPlugin, ResponseValidationPlugin } from "@orpc/contract/plugins";
import { StandardOpenAPISerializer } from "@orpc/openapi-client/standard";
import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import { z } from "zod";

import {
  type ContractClient,
  type ContractClientError,
  type ContractClientOptions,
  ContractClientHttpError,
  ContractClientRequestValidationError,
  ContractClientResponseValidationError,
  ContractClientTransportError,
  ContractClientUnexpectedError,
  createContractClient,
  ORPC_CLIENT_REQUEST_VALIDATION_FAILURE_LOG_MESSAGE,
  ORPC_CLIENT_REQUEST_VALIDATION_FAILURE_METRIC,
  ORPC_CLIENT_RESPONSE_VALIDATION_FAILURE_LOG_MESSAGE,
  ORPC_CLIENT_RESPONSE_VALIDATION_FAILURE_METRIC,
} from "../index";

import { DownstreamHttpError } from "./internal/preserveHttpError";

const OUTPUT = z.object({ createdAt: z.coerce.date(), name: z.string() });
const CONTRACT = {
  workers: {
    get: oc
      .route({ method: "GET", path: "/workers/{workerId}", inputStructure: "detailed" })
      .input(
        z.object({
          params: z.object({ workerId: z.string() }),
          query: z.object({ limit: z.number().int() }),
        }),
      )
      .output(OUTPUT),
  },
  optional: oc
    .route({ method: "GET", path: "/optional" })
    .input(z.object({ limit: z.number() }).optional())
    .output(z.string()),
  defaultRoute: oc.input(z.object({ names: z.array(z.string()) })),
};
const INPUT = { params: { workerId: "worker-123" }, query: { limit: 2 } };
const BODY = { name: "Test Worker", createdAt: "2026-01-02T03:04:05.000Z" };
const ERROR_BODY = {
  errors: [{ id: "error-123", code: "downstream", status: "404", detail: "private response" }],
};
const TAGS = {
  procedure: "workers.get",
  method: "GET",
  path: "/workers/{workerId}",
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function setup(options: Partial<ContractClientOptions> = {}) {
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json(BODY));
  vi.stubGlobal("fetch", fetch);
  const logger = { error: vi.fn() };
  const metrics = { increment: vi.fn() };
  const client = createContractClient(CONTRACT, {
    url: "https://example.com",
    logger,
    metrics,
    ...options,
  });
  return { client, fetch, logger, metrics };
}

function setupDeclaredError() {
  const { fetch, logger, metrics } = setup();
  const client = createContractClient(
    CONTRACT.workers.get.errors({
      NOT_FOUND: { status: 404, data: z.object({ at: z.coerce.date() }) },
    }),
    { url: "https://example.com", logger, metrics },
  );
  return { client, fetch, logger, metrics };
}

function setupCustomError() {
  const { fetch, logger, metrics } = setup();
  const bodySchema = apiErrors.extend({ message: z.string() });
  const client = createContractClient(
    CONTRACT.workers.get.errors({
      NOT_FOUND: { data: apiErrors },
      UNPROCESSABLE_CONTENT: customError({ status: 422, body: bodySchema }),
    }),
    { url: "https://example.com", logger, metrics },
  );
  return { client, fetch, logger, metrics, bodySchema };
}

describe(createContractClient, () => {
  it("returns parsed output and sends detailed params, query, async headers and signal", async () => {
    const { client, fetch } = setup({ headers: async () => ({ authorization: "token" }) });
    const controller = new AbortController();
    const result = await client.workers.get(INPUT, {
      signal: controller.signal,
      context: {},
      lastEventId: "event",
    });
    expect(result).toEqual(
      success({ name: "Test Worker", createdAt: new Date("2026-01-02T03:04:05.000Z") }),
    );
    const request = fetch.mock.calls[0]?.[0];
    expect(request).toBeInstanceOf(Request);
    if (!(request instanceof Request)) {
      throw new TypeError("Expected a request");
    }
    expect(request.url).toBe("https://example.com/workers/worker-123?limit=2");
    expect(request.headers.get("authorization")).toBe("token");
    controller.abort();
    expect(request.signal.aborted).toBe(true);
    expect(Object.keys(client)).toEqual(["workers", "optional", "defaultRoute"]);
    expect(Object.keys(client.workers)).toEqual(["get"]);
  });

  it.each(["bind", "valueOf", "toString", "toJSON"] as const)(
    "binds the full path for the proxy unwrap key %s and validates its response",
    async (key) => {
      const { fetch, logger } = setup();
      const procedure = oc.route({ method: "GET", path: "/reserved" }).output(OUTPUT);
      const contract = {
        workers: { bind: procedure, valueOf: procedure, toString: procedure, toJSON: procedure },
      };
      const client = createContractClient(contract, { url: "https://example.com", logger });
      expect(await client.workers[key]()).toEqual(
        success({ ...BODY, createdAt: new Date(BODY.createdAt) }),
      );
      expect(fetch).toHaveBeenCalledOnce();
      expect(fetch.mock.calls[0]?.[0]).toHaveProperty("url", "https://example.com/reserved");
      fetch.mockResolvedValue(Response.json({}));
      const result = await client.workers[key]();
      expect(isFailure(result) && result.error._tag).toBe("responseValidation");
      expect(logger.error.mock.calls[0]?.[1]).toHaveProperty("procedure", `workers.${key}`);
    },
  );

  it("preserves a declared 429 body, status and Retry-After header", async () => {
    const { fetch, logger, metrics } = setup();
    const client = createContractClient(
      CONTRACT.workers.get.errors({ TOO_MANY_REQUESTS: { status: 429, data: apiErrors } }),
      { url: "https://example.com", logger, metrics },
    );
    fetch.mockResolvedValue(
      Response.json(ERROR_BODY, { status: 429, headers: { "retry-after": "10" } }),
    );
    const result = await client(INPUT);
    expect(isFailure(result) && result.error).toMatchObject({
      _tag: "http",
      downstreamStatus: 429,
      status: 429,
      headers: { "retry-after": "10" },
      body: ERROR_BODY,
    });
    expect(logger.error).not.toHaveBeenCalled();
    expect(metrics.increment).not.toHaveBeenCalled();
  });

  it("preserves procedure argument types, optional inputs, output types and typed context", async () => {
    const { client, fetch } = setup();
    expectTypeOf<Parameters<typeof client.workers.get>>().toEqualTypeOf<
      Parameters<ContractRouterClient<typeof CONTRACT>["workers"]["get"]>
    >();
    expectTypeOf<Parameters<typeof client.optional>>().toEqualTypeOf<
      Parameters<ContractRouterClient<typeof CONTRACT>["optional"]>
    >();
    expectTypeOf<Awaited<ReturnType<typeof client.workers.get>>>().toEqualTypeOf<
      ServiceResult<
        { name: string; createdAt: Date },
        ContractClientError<z.output<typeof apiErrors> | undefined>
      >
    >();
    expectTypeOf<
      Parameters<ContractClient<typeof CONTRACT, { token: string }>["workers"]["get"]>
    >().toEqualTypeOf<
      Parameters<ContractRouterClient<typeof CONTRACT, { token: string }>["workers"]["get"]>
    >();
    expectTypeOf<ContractClientHttpError["body"]>().toBeUnknown();
    expectTypeOf<Extract<ContractClientError, { _tag: "http" }>["body"]>().toBeUnknown();
    fetch.mockResolvedValue(Response.json("ok"));
    expect(await client.optional()).toEqual(success("ok"));
  });

  it.each([
    [400, "badRequest", 400],
    [401, "unauthorized", 401],
    [403, "forbidden", 403],
    [404, "notFound", 404],
    [409, "conflict", 409],
    [422, "unprocessableEntity", 422],
    [429, "tooManyRequests", 429],
    [503, "internal", 500],
  ])(
    "returns HTTP %i with service code %s and no telemetry",
    async (status, code, serviceStatus) => {
      const { client, fetch, logger, metrics } = setup();
      const body = ERROR_BODY;
      fetch.mockResolvedValue(Response.json(body, { status, headers: { "retry-after": "10" } }));
      const result = await client.workers.get(INPUT);
      expect(isFailure(result)).toBe(true);
      if (!isFailure(result)) {
        throw new Error("Expected failure");
      }
      expect(result.error).toBeInstanceOf(ContractClientHttpError);
      if (result.error._tag === "http") {
        expectTypeOf(result.error.body).toEqualTypeOf<z.output<typeof apiErrors> | undefined>();
        const firstError = result.error.body?.errors[0];
        expectTypeOf(firstError).toEqualTypeOf<
          z.output<typeof apiErrors>["errors"][number] | undefined
        >();
        expect(firstError?.code).toBe("downstream");
      }
      expect(result.error).toMatchObject({
        _tag: "http",
        downstreamStatus: status,
        status: serviceStatus,
        body,
        headers: { "retry-after": "10" },
        issues: [{ code }],
      });
      expect(result.error.message).toBe(`[${code}]: workers.get responded with ${status}`);
      expect(result.error.cause).toBeInstanceOf(Error);
      expect(logger.error).not.toHaveBeenCalled();
      expect(metrics.increment).not.toHaveBeenCalled();
    },
  );

  it.each([503, 429])(
    "returns response validation for HTTP %i when JSON cannot be decoded",
    async (status) => {
      const { client, fetch, logger, metrics } = setup();
      fetch.mockResolvedValue(
        new Response("<html>Service unavailable</html>", {
          status,
          headers: { "content-type": "application/json", "retry-after": "10" },
        }),
      );
      const result = await client.workers.get(INPUT);
      const issues = [{ path: "", code: "unparseable_body" }];
      expect(isFailure(result) && result.error).toMatchObject({
        _tag: "responseValidation",
        validationIssues: issues,
      });
      expect(logger.error).toHaveBeenCalledExactlyOnceWith(
        ORPC_CLIENT_RESPONSE_VALIDATION_FAILURE_LOG_MESSAGE,
        { ...TAGS, logContext: "ContractClient", issues, status },
      );
      expect(metrics.increment).toHaveBeenCalledExactlyOnceWith(
        ORPC_CLIENT_RESPONSE_VALIDATION_FAILURE_METRIC,
        1,
        TAGS,
      );
    },
  );

  it("validates a received status below 200", async () => {
    const { client, fetch } = setup();
    fetch.mockResolvedValue(Response.error());
    const result = await client.workers.get(INPUT);
    expect(isFailure(result) && result.error).toMatchObject({
      _tag: "responseValidation",
      validationIssues: [{ path: "", code: "invalid_type" }],
    });
  });

  it("validates malformed successful JSON without pre-reading success bodies", async () => {
    const { client, fetch, logger, metrics } = setup();
    const response = new Response("{", { headers: { "content-type": "application/json" } });
    const clone = vi.spyOn(response, "clone");
    const text = vi.spyOn(response, "text");
    fetch.mockResolvedValue(response);
    const result = await client.workers.get(INPUT);
    expect(isFailure(result) && result.error).toMatchObject({
      _tag: "responseValidation",
      validationIssues: [{ path: "", code: "unparseable_body" }],
    });
    expect(logger.error).toHaveBeenCalledExactlyOnceWith(
      ORPC_CLIENT_RESPONSE_VALIDATION_FAILURE_LOG_MESSAGE,
      {
        ...TAGS,
        logContext: "ContractClient",
        status: 200,
        issues: [{ path: "", code: "unparseable_body" }],
      },
    );
    expect(metrics.increment).toHaveBeenCalledExactlyOnceWith(
      ORPC_CLIENT_RESPONSE_VALIDATION_FAILURE_METRIC,
      1,
      TAGS,
    );
    expect(clone).not.toHaveBeenCalled();
    expect(text).toHaveBeenCalledOnce();
  });

  it("runs caller adapter interceptors and preserves their arrays", async () => {
    const adapterInterceptor = vi.fn<
      NonNullable<NonNullable<ContractClientOptions["link"]>["adapterInterceptors"]>[number]
    >(async ({ next }) => await next());
    const adapterInterceptors = [adapterInterceptor];
    const { client, fetch } = setup({ link: { adapterInterceptors } });
    fetch.mockResolvedValue(Response.json(ERROR_BODY, { status: 404 }));
    const result = await client.workers.get(INPUT);
    expect(isFailure(result) && result.error).toMatchObject({
      _tag: "http",
      downstreamStatus: 404,
      body: ERROR_BODY,
    });
    expect(adapterInterceptor).toHaveBeenCalledOnce();
    expect(adapterInterceptors).toHaveLength(1);
  });

  it("keeps an error thrown by a caller after receiving a response unexpected", async () => {
    const cause = new Error("interceptor failed");
    const { client, fetch } = setup({
      link: {
        adapterInterceptors: [
          async ({ next }) => {
            await next();
            throw cause;
          },
        ],
      },
    });
    fetch.mockResolvedValue(
      new Response("{", { status: 503, headers: { "content-type": "application/json" } }),
    );
    const result = await client.workers.get(INPUT);
    expect(isFailure(result) && result.error).toMatchObject({ _tag: "unexpected", cause });
  });

  it("allows caller interceptors to replace context on successful and failed calls", async () => {
    const { client, fetch } = setup({
      link: { interceptors: [async (options) => await options.next({ ...options, context: {} })] },
    });
    expect(await client.workers.get(INPUT, { context: { original: true } })).toEqual(
      success({ ...BODY, createdAt: new Date(BODY.createdAt) }),
    );
    fetch.mockResolvedValue(
      Response.json(ERROR_BODY, {
        status: 503,
        headers: { "retry-after": "10" },
      }),
    );
    const result = await client.workers.get(INPUT, { context: { original: true } });
    expect(isFailure(result) && result.error).toMatchObject({
      _tag: "http",
      downstreamStatus: 503,
      headers: { "retry-after": "10" },
      body: ERROR_BODY,
    });
  });

  it("keeps validation working when a caller reconstructs link options", async () => {
    const { client, fetch, logger } = setup({
      link: {
        interceptors: [
          async ({ next, path, input, context }) => await next({ path, input, context }),
        ],
      },
    });
    fetch.mockResolvedValue(Response.json({}));
    const result = await client.workers.get(INPUT);
    expect(isFailure(result) && result.error._tag).toBe("responseValidation");
    expect(logger.error).toHaveBeenCalledOnce();
  });

  it("allows a caller plugin to reconstruct options before sending a request", async () => {
    const { client } = setup({
      link: {
        plugins: [
          {
            order: 1_200_001,
            init: (options) => {
              options.interceptors ??= [];
              options.interceptors.push(
                async ({ next, context, path, input }) => await next({ context, path, input }),
              );
            },
          },
        ],
      },
    });
    expect(await client.workers.get(INPUT)).toEqual(
      success({ ...BODY, createdAt: new Date(BODY.createdAt) }),
    );
  });

  it("omits HTTP status when a caller plugin supplies output without an HTTP response", async () => {
    const { client, fetch, logger } = setup({
      link: {
        plugins: [
          {
            order: 1_200_001,
            init: (options) => {
              options.interceptors ??= [];
              options.interceptors.push(async () => ({}));
            },
          },
        ],
      },
    });
    const result = await client.workers.get(INPUT);
    expect(isFailure(result) && result.error._tag).toBe("responseValidation");
    expect(fetch).not.toHaveBeenCalled();
    expect(logger.error.mock.calls[0]?.[1]).not.toHaveProperty("status");
  });

  it("preserves class context identity and prototype getters in caller adapter interceptors", async () => {
    class CallContext {
      public get token(): string {
        return "prototype-token";
      }
    }
    const context = new CallContext();
    const adapterInterceptor = vi.fn<
      NonNullable<
        NonNullable<ContractClientOptions<CallContext>["link"]>["adapterInterceptors"]
      >[number]
    >(async ({ context: received, next }) => {
      expect(received).toBe(context);
      expect(received.token).toBe("prototype-token");
      return await next();
    });
    const { fetch } = setup();
    const client = createContractClient<typeof CONTRACT, CallContext>(CONTRACT, {
      url: "https://example.com",
      logger: { error: vi.fn() },
      link: { adapterInterceptors: [adapterInterceptor] },
    });
    expect(await client.workers.get(INPUT, { context })).toHaveProperty("value");
    expect(adapterInterceptor).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("keeps caller adapter interceptor writes on the caller's original context", async () => {
    const context: { response?: Response } = {};
    const { fetch } = setup();
    const response = Response.json(BODY);
    fetch.mockResolvedValue(response);
    const client = createContractClient<typeof CONTRACT, typeof context>(CONTRACT, {
      url: "https://example.com",
      logger: { error: vi.fn() },
      link: {
        adapterInterceptors: [
          async ({ context: received, next }) => {
            expect(received).toBe(context);
            const response = await next();
            received.response = response;
            return response;
          },
        ],
      },
    });
    expect(await client.workers.get(INPUT, { context })).toHaveProperty("value");
    expect(context.response).toBe(response);
  });

  it.each([
    { body: '"unavailable"', wrap: false },
    { body: '"unavailable"', wrap: true },
    { body: "{", wrap: false },
    { body: "{", wrap: true },
  ])(
    "keeps a caller replacement error unexpected for $body (wrap: $wrap)",
    async ({ body, wrap }) => {
      let replacement: Error | undefined;
      const { client, fetch } = setup({
        link: {
          interceptors: [
            async ({ next }) => {
              try {
                return await next();
              } catch (cause) {
                replacement = wrap
                  ? new Error("caller interceptor failed", { cause })
                  : new Error("caller interceptor failed");
                throw replacement;
              }
            },
          ],
        },
      });
      fetch.mockResolvedValue(
        new Response(body, { status: 503, headers: { "content-type": "application/json" } }),
      );
      const result = await client.workers.get(INPUT);
      expect(isFailure(result) && result.error).toMatchObject({
        _tag: "unexpected",
        cause: replacement,
      });
      expect(isFailure(result) && result.error.cause).toBe(replacement);
    },
  );

  it("does not traverse an extra caller wrapper even with oRPC's parse error message", async () => {
    let replacement: Error | undefined;
    const { client, fetch } = setup({
      link: {
        interceptors: [
          async ({ next }) => {
            try {
              return await next();
            } catch (cause) {
              replacement = new Error(
                "Cannot parse response body, please check the response body and content-type.",
                { cause },
              );
              throw replacement;
            }
          },
        ],
      },
    });
    fetch.mockResolvedValue(
      new Response("{", { status: 503, headers: { "content-type": "application/json" } }),
    );
    const result = await client.workers.get(INPUT);
    expect(isFailure(result) && result.error).toMatchObject({
      _tag: "unexpected",
      cause: replacement,
    });
  });

  it("does not pair a replacement status with a reused response marker", async () => {
    const { client, fetch } = setup({
      link: {
        interceptors: [
          async ({ next }) => {
            try {
              return await next();
            } catch (cause) {
              if (!(cause instanceof DownstreamHttpError)) {
                throw cause;
              }
              throw new ORPCError("CONFLICT", {
                status: 409,
                data: "replaced",
                cause,
              });
            }
          },
        ],
      },
    });
    fetch.mockResolvedValue(
      Response.json(
        { errors: [{ detail: "unavailable" }] },
        { status: 503, headers: { "retry-after": "10" } },
      ),
    );
    const result = await client.workers.get(INPUT);
    expect(isFailure(result) && result.error).toMatchObject({ _tag: "unexpected" });
    expect(isFailure(result) && result.error.cause).toBeInstanceOf(ORPCError);
  });

  it("does not accept oRPC's parse wrapper around a redirect marker", async () => {
    let replacement: Error | undefined;
    const { client, fetch } = setup({
      link: {
        interceptors: [
          async ({ next }) => {
            try {
              return await next();
            } catch (cause) {
              replacement = new Error(
                "Cannot parse response body, please check the response body and content-type.",
                { cause },
              );
              throw replacement;
            }
          },
        ],
      },
    });
    fetch.mockResolvedValue(
      new Response(null, { status: 302, headers: { location: "https://example.com/elsewhere" } }),
    );
    const result = await client.workers.get(INPUT);
    expect(isFailure(result) && result.error).toMatchObject({
      _tag: "unexpected",
      cause: replacement,
    });
  });

  it("returns an ORPCError a caller interceptor throws as unexpected", async () => {
    const cause = new ORPCError("SERVICE_UNAVAILABLE", {
      status: 503,
      data: { body: "unavailable", headers: { "retry-after": "10" }, status: 503 },
    });
    const { client, fetch } = setup({
      link: {
        interceptors: [
          async () => {
            throw cause;
          },
        ],
      },
    });
    const result = await client.workers.get(INPUT);
    expect(isFailure(result) && result.error).toMatchObject({ _tag: "unexpected", cause });
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    {
      name: "an empty JSON body",
      body: "",
      headers: { "content-type": "application/json" },
    },
    {
      name: "a JSON body without content type",
      body: '{"error":true}',
      headers: {},
    },
    {
      name: "a plain text body",
      body: "unavailable",
      headers: { "content-type": "text/plain" },
    },
  ])("validates $name on HTTP errors", async ({ body, headers }) => {
    const { client, fetch } = setup();
    const response = new Response(body, { status: 503, headers });
    if (!("content-type" in headers)) {
      response.headers.delete("content-type");
    }
    const text = vi.spyOn(response, "text");
    const clone = vi.spyOn(response, "clone");
    fetch.mockResolvedValue(response);
    const result = await client.workers.get(INPUT);
    expect(isFailure(result) && result.error._tag).toBe("responseValidation");
    expect(text).toHaveBeenCalledOnce();
    expect(clone).not.toHaveBeenCalled();
  });

  it("validates file responses without interpreting their JSON content type", async () => {
    const { client, fetch } = setup();
    fetch.mockResolvedValue(
      new Response("not JSON", {
        status: 503,
        headers: {
          "content-type": "application/json",
          "content-disposition": "attachment; filename=error.json",
        },
      }),
    );
    const result = await client.workers.get(INPUT);
    expect(isFailure(result) && result.error._tag).toBe("responseValidation");
  });

  it("reads and deserializes multipart error bodies once", async () => {
    const deserialize = vi.spyOn(StandardOpenAPISerializer.prototype, "deserialize");
    const { client, fetch } = setup();
    const body = new FormData();
    body.set("error", "unavailable");
    const response = new Response(body, { status: 503 });
    const formData = vi.spyOn(response, "formData");
    const clone = vi.spyOn(response, "clone");
    fetch.mockResolvedValue(response);
    const result = await client.workers.get(INPUT);
    expect(isFailure(result) && result.error._tag).toBe("responseValidation");
    expect(formData).toHaveBeenCalledOnce();
    expect(deserialize).toHaveBeenCalledOnce();
    expect(clone).not.toHaveBeenCalled();
  });

  it("validates malformed multipart HTTP error bodies", async () => {
    const { client, fetch } = setup();
    fetch.mockResolvedValue(
      new Response("invalid multipart", {
        status: 503,
        headers: { "content-type": "multipart/form-data" },
      }),
    );
    const result = await client.workers.get(INPUT);
    expect(isFailure(result) && result.error._tag).toBe("responseValidation");
  });

  it.each([
    { "content-type": "application/json" },
    { "content-type": "multipart/form-data" },
    { "content-type": "text/plain" },
    { "content-type": "application/octet-stream" },
    { "content-type": "application/json", "content-disposition": "attachment; filename=error" },
  ])("validates unreadable HTTP error bodies with %o", async (headers) => {
    const { client, fetch } = setup();
    const stream = new ReadableStream({
      start: (controller) => {
        controller.error(new Error("unreadable"));
      },
    });
    fetch.mockResolvedValue(new Response(stream, { status: 503, headers }));
    const result = await client.workers.get(INPUT);
    expect(isFailure(result) && result.error._tag).toBe("responseValidation");
  });

  it.each([
    { status: 200, message: "terminated" },
    { status: 503, message: "terminated" },
    { status: 200, message: "fetch failed" },
    { status: 503, message: "fetch failed" },
  ])(
    "returns network for an interrupted HTTP $status body ($message)",
    async ({ status, message }) => {
      const { client, fetch, logger, metrics } = setup();
      const stream = new ReadableStream({
        start: (controller) => {
          controller.error(new TypeError(message));
        },
      });
      fetch.mockResolvedValue(
        new Response(stream, { status, headers: { "content-type": "application/json" } }),
      );
      const result = await client.workers.get(INPUT);
      expect(isFailure(result) && result.error).toMatchObject({
        _tag: "transport",
        reason: "network",
      });
      expect(logger.error).not.toHaveBeenCalled();
      expect(metrics.increment).not.toHaveBeenCalled();
    },
  );

  it.each(["application/json", "multipart/form-data", "text/plain"])(
    "reads %s HTTP error bodies only once",
    async (contentType) => {
      const { client, fetch } = setup();
      const response = new Response("{", { status: 503, headers: { "content-type": contentType } });
      const clone = vi.spyOn(response, "clone");
      const text = vi.spyOn(response, "text");
      const formData = vi.spyOn(response, "formData");
      fetch.mockResolvedValue(response);
      const result = await client.workers.get(INPUT);
      expect(isFailure(result) && result.error._tag).toBe("responseValidation");
      expect(clone).not.toHaveBeenCalled();
      expect(text).toHaveBeenCalledTimes(contentType === "multipart/form-data" ? 0 : 1);
      expect(formData).toHaveBeenCalledTimes(contentType === "multipart/form-data" ? 1 : 0);
    },
  );

  it("validates event iterators without calling text or formData on an HTTP error", async () => {
    const { client, fetch } = setup();
    const response = new Response("event: message\ndata: 1\n\n", {
      status: 503,
      headers: { "content-type": "text/event-stream" },
    });
    const clone = vi.spyOn(response, "clone");
    const text = vi.spyOn(response, "text");
    const formData = vi.spyOn(response, "formData");
    fetch.mockResolvedValue(response);
    const result = await client.workers.get(INPUT);
    expect(isFailure(result) && result.error._tag).toBe("responseValidation");
    expect(clone).not.toHaveBeenCalled();
    expect(text).not.toHaveBeenCalled();
    expect(formData).not.toHaveBeenCalled();
  });

  it("parses the decoded body against a declared error schema once", async () => {
    const { client, fetch, logger, metrics } = setupDeclaredError();
    const deserialize = vi.spyOn(StandardOpenAPISerializer.prototype, "deserialize");
    const response = Response.json(
      { at: "2026-01-02T03:04:05.000Z" },
      {
        status: 404,
        headers: { "x-request-id": "request-123" },
      },
    );
    const text = vi.spyOn(response, "text");
    fetch.mockResolvedValue(response);
    const result = await client(INPUT);
    expect(isFailure(result) && result.error).toMatchObject({
      _tag: "http",
      downstreamStatus: 404,
      body: { at: new Date("2026-01-02T03:04:05.000Z") },
      headers: { "x-request-id": "request-123" },
      cause: expect.any(DownstreamHttpError),
    });
    expect(text).toHaveBeenCalledOnce();
    expect(deserialize).toHaveBeenCalledOnce();
    expect(logger.error).not.toHaveBeenCalled();
    expect(metrics.increment).not.toHaveBeenCalled();
  });

  it("validates JSON:API bodies on a procedure that declares NOT_FOUND", async () => {
    const { fetch, logger, metrics } = setup();
    const client = createContractClient(
      CONTRACT.workers.get.errors({
        NOT_FOUND: { data: apiErrors },
      }),
      { url: "https://example.com", logger, metrics },
    );
    fetch.mockResolvedValue(
      Response.json(ERROR_BODY, {
        status: 404,
        headers: { "x-request-id": "request-123" },
      }),
    );
    const result = await client(INPUT);
    expect(isFailure(result) && result.error).toMatchObject({
      _tag: "http",
      downstreamStatus: 404,
      body: ERROR_BODY,
      headers: { "x-request-id": "request-123" },
    });
    expect(logger.error).not.toHaveBeenCalled();
    expect(metrics.increment).not.toHaveBeenCalled();
  });

  it("validates a custom error's bare body and infers its output alongside apiErrors", async () => {
    const { client, fetch, logger, metrics, bodySchema } = setupCustomError();
    fetch.mockResolvedValue(
      Response.json(
        { message: "Payout settings cannot be updated", errors: [], extra: "stripped" },
        { status: 422, headers: { "retry-after": "30" } },
      ),
    );
    const result = await client(INPUT);
    if (!isFailure(result) || result.error._tag !== "http") {
      throw new Error("Expected HTTP failure");
    }
    expectTypeOf(result.error.body).toEqualTypeOf<
      z.output<typeof bodySchema> | z.output<typeof apiErrors> | undefined
    >();
    expectTypeOf<Extract<typeof result.error.body, CustomErrorResponse>>().toBeNever();
    expect(result.error).toMatchObject({
      downstreamStatus: 422,
      status: 422,
      headers: { "retry-after": "30" },
    });
    expect(result.error.body).toEqual({
      message: "Payout settings cannot be updated",
      errors: [],
    });
    expect(logger.error).not.toHaveBeenCalled();
    expect(metrics.increment).not.toHaveBeenCalled();
  });

  it.each([
    {
      name: "an invalid custom body",
      body: { message: 123, errors: [] },
      issues: [{ path: "message", code: "invalid_type" }],
    },
    {
      name: "a handler envelope instead of the bare body",
      body: { body: { message: "Payout settings cannot be updated", errors: [] } },
      issues: [
        { path: "errors", code: "invalid_type" },
        { path: "message", code: "invalid_type" },
      ],
    },
  ])("rejects $name with sanitized custom body issues", async ({ body, issues }) => {
    const { client, fetch, logger, metrics } = setupCustomError();
    fetch.mockResolvedValue(Response.json(body, { status: 422 }));
    const result = await client(INPUT);
    expect(isFailure(result) && result.error).toMatchObject({
      _tag: "responseValidation",
      validationIssues: issues,
    });
    const tags = { method: "GET", path: "/workers/{workerId}", procedure: "" };
    expect(logger.error).toHaveBeenCalledExactlyOnceWith(
      ORPC_CLIENT_RESPONSE_VALIDATION_FAILURE_LOG_MESSAGE,
      { ...tags, logContext: "ContractClient", issues, status: 422 },
    );
    expect(metrics.increment).toHaveBeenCalledExactlyOnceWith(
      ORPC_CLIENT_RESPONSE_VALIDATION_FAILURE_METRIC,
      1,
      tags,
    );
  });

  it("validates a regular 404 beside a custom 422 declaration", async () => {
    const { client, fetch, logger, metrics } = setupCustomError();
    fetch.mockResolvedValue(Response.json(ERROR_BODY, { status: 404 }));
    const result = await client(INPUT);
    expect(isFailure(result) && result.error).toMatchObject({
      _tag: "http",
      downstreamStatus: 404,
      body: ERROR_BODY,
    });
    expect(logger.error).not.toHaveBeenCalled();
    expect(metrics.increment).not.toHaveBeenCalled();
  });

  it("returns and infers a custom body schema's transformed output", async () => {
    const { fetch, logger } = setup();
    const bodySchema = apiErrors.extend({ message: z.string().transform((value) => value.length) });
    const client = createContractClient(
      CONTRACT.workers.get.errors({
        UNPROCESSABLE_CONTENT: customError({ status: 422, body: bodySchema }),
      }),
      { url: "https://example.com", logger },
    );
    fetch.mockResolvedValue(Response.json({ message: "invalid", errors: [] }, { status: 422 }));
    const result = await client(INPUT);
    if (!isFailure(result) || result.error._tag !== "http") {
      throw new Error("Expected HTTP failure");
    }
    expectTypeOf(result.error.body).toEqualTypeOf<
      z.output<typeof bodySchema> | z.output<typeof apiErrors> | undefined
    >();
    expectTypeOf<z.output<typeof bodySchema>["message"]>().toBeNumber();
    expect(result.error.body).toEqual({ message: 7, errors: [] });
  });

  it("infers the union of declared error schema outputs for each nested procedure", async () => {
    const { fetch, logger } = setup();
    const conflict = z.object({ retryAt: z.string().transform((value) => new Date(value)) });
    const contract = {
      workers: {
        get: CONTRACT.workers.get.errors({
          NOT_FOUND: { data: apiErrors },
          CONFLICT: { data: conflict },
          FORBIDDEN: { status: 403 },
        }),
        optional: CONTRACT.optional,
      },
    };
    const client = createContractClient(contract, { url: "https://example.com", logger });
    type Body = z.output<typeof apiErrors> | { retryAt: Date } | undefined;
    expectTypeOf<Awaited<ReturnType<typeof client.workers.get>>>().toEqualTypeOf<
      ServiceResult<{ name: string; createdAt: Date }, ContractClientError<Body>>
    >();
    expectTypeOf<Awaited<ReturnType<typeof client.workers.optional>>>().toEqualTypeOf<
      ServiceResult<string, ContractClientError<z.output<typeof apiErrors> | undefined>>
    >();
    expectTypeOf<Parameters<typeof client.workers.get>>().toEqualTypeOf<
      Parameters<ContractRouterClient<typeof contract>["workers"]["get"]>
    >();
    fetch.mockResolvedValue(
      Response.json({ retryAt: "2026-01-02T03:04:05.000Z" }, { status: 409 }),
    );
    const result = await client.workers.get(INPUT);
    expect(
      matchServiceResult(result, {
        onSuccess: (value) => value.name,
        onError: {
          http: (error) => {
            expectTypeOf(error.body).toEqualTypeOf<Body>();
            return "http";
          },
          requestValidation: () => "request",
          responseValidation: () => "response",
          transport: () => "transport",
          unexpected: () => "unexpected",
        },
      }),
    ).toBe("http");
    if (!isFailure(result) || result.error._tag !== "http") {
      throw new Error("Expected HTTP failure");
    }
    expectTypeOf(result.error.body).toEqualTypeOf<Body>();
    expect(result.error.body).toEqual({ retryAt: new Date("2026-01-02T03:04:05.000Z") });
  });

  it("returns sanitized response validation with status for an invalid JSON:API body", async () => {
    const { client, fetch, logger, metrics } = setup();
    fetch.mockResolvedValue(Response.json({ message: "private value" }, { status: 404 }));
    const result = await client.workers.get(INPUT);
    const issues = [{ path: "errors", code: "invalid_type" }];
    expect(isFailure(result) && result.error).toMatchObject({
      _tag: "responseValidation",
      validationIssues: issues,
    });
    expect(logger.error).toHaveBeenCalledExactlyOnceWith(
      ORPC_CLIENT_RESPONSE_VALIDATION_FAILURE_LOG_MESSAGE,
      { ...TAGS, logContext: "ContractClient", issues, status: 404 },
    );
    expect(metrics.increment).toHaveBeenCalledExactlyOnceWith(
      ORPC_CLIENT_RESPONSE_VALIDATION_FAILURE_METRIC,
      1,
      TAGS,
    );
    expect(JSON.stringify(logger.error.mock.calls)).not.toContain("private value");
  });

  it("rejects invalid declared error data and sanitizes dynamic keys against its schema", async () => {
    const { fetch, logger, metrics } = setup();
    const client = createContractClient(
      CONTRACT.workers.get.errors({
        NOT_FOUND: { data: z.object({ records: z.record(z.number()) }) },
      }),
      { url: "https://example.com", logger, metrics },
    );
    fetch.mockResolvedValue(
      Response.json({ records: { "private@example.com": "secret" } }, { status: 404 }),
    );
    const result = await client(INPUT);
    expect(isFailure(result) && result.error).toMatchObject({
      _tag: "responseValidation",
      validationIssues: [{ path: "records.*", code: "invalid_type" }],
    });
    expect(JSON.stringify(logger.error.mock.calls)).not.toMatch(/private@example.com|secret/);
  });

  it("uses any matching declared schema when several codes share a status", async () => {
    const { fetch, logger } = setup();
    const client = createContractClient(
      CONTRACT.workers.get.errors({
        FIRST: { status: 409, data: z.object({ first: z.string() }) },
        SECOND: { status: 409, data: z.object({ second: z.coerce.date() }) },
      }),
      { url: "https://example.com", logger },
    );
    fetch.mockResolvedValue(Response.json({ second: "2026-01-02" }, { status: 409 }));
    const result = await client(INPUT);
    expect(isFailure(result) && result.error).toMatchObject({
      _tag: "http",
      downstreamStatus: 409,
      body: { second: new Date("2026-01-02") },
    });
  });

  it("returns response validation when the only matching error schema throws", async () => {
    const { fetch, logger, metrics } = setup();
    const throwing = z.object({ conflict: z.string() }).superRefine(() => {
      throw new Error("refinement bug");
    });
    const client = createContractClient(
      CONTRACT.workers.get.errors({ CONFLICT: { status: 409, data: throwing } }),
      { url: "https://example.com", logger, metrics },
    );
    fetch.mockResolvedValue(Response.json({ conflict: "taken" }, { status: 409 }));
    const result = await client(INPUT);
    expect(isFailure(result) && result.error).toMatchObject({
      _tag: "responseValidation",
      validationIssues: [{ path: "", code: "schema_validation_threw" }],
    });
    expect(logger.error).toHaveBeenCalledOnce();
    expect(metrics.increment).toHaveBeenCalledOnce();
  });

  it("uses a matching error schema when another schema for the same status throws", async () => {
    const { fetch, logger } = setup();
    const refinement = vi.fn(() => {
      throw new Error("refinement bug");
    });
    const client = createContractClient(
      CONTRACT.workers.get.errors({
        FIRST: { status: 409, data: z.object({ first: z.string() }).superRefine(refinement) },
        SECOND: { status: 409, data: z.object({ second: z.string() }) },
      }),
      { url: "https://example.com", logger },
    );
    fetch.mockResolvedValue(
      Response.json({ first: "reaches the refinement", second: "taken" }, { status: 409 }),
    );
    const result = await client(INPUT);
    expect(isFailure(result) && result.error).toMatchObject({
      _tag: "http",
      downstreamStatus: 409,
    });
    expect(isFailure(result) && result.error._tag === "http" && result.error.body).toStrictEqual({
      second: "taken",
    });
    expect(refinement).toHaveBeenCalled();
  });

  it("returns unexpected when mapping a failure throws", async () => {
    const { fetch, logger } = setup();
    const contract = CONTRACT.workers.get.errors({});
    Object.defineProperty(contract["~orpc"], "errorMap", {
      value: new Proxy(
        {},
        {
          ownKeys: () => {
            throw new Error("error map bug");
          },
        },
      ),
    });
    const client = createContractClient(contract, { url: "https://example.com", logger });
    fetch.mockResolvedValue(Response.json(ERROR_BODY, { status: 404 }));
    const result = await client(INPUT);
    expect(isFailure(result) && result.error._tag).toBe("unexpected");
    expect(isFailure(result) && result.error.cause).toBeInstanceOf(DownstreamHttpError);
    expect(isFailure(result) && result.error.cause).toMatchObject({
      status: 404,
      body: ERROR_BODY,
    });
  });

  it.each([{}, { NOT_FOUND: { status: 404 } }])(
    "falls back to apiErrors when declared data is absent: %o",
    async (errorMap) => {
      const { fetch, logger } = setup();
      const client = createContractClient(CONTRACT.workers.get.errors(errorMap), {
        url: "https://example.com",
        logger,
      });
      expectTypeOf<Awaited<ReturnType<typeof client>>>().toEqualTypeOf<
        ServiceResult<
          { name: string; createdAt: Date },
          ContractClientError<z.output<typeof apiErrors> | undefined>
        >
      >();
      fetch.mockResolvedValue(Response.json(ERROR_BODY, { status: 404 }));
      const result = await client(INPUT);
      expect(isFailure(result) && result.error).toMatchObject({
        _tag: "http",
        downstreamStatus: 404,
        body: ERROR_BODY,
      });
    },
  );

  it("ignores undefined entries in a procedure's error map", async () => {
    const { fetch, logger } = setup();
    const contract = CONTRACT.workers.get.errors({});
    Object.defineProperty(contract["~orpc"].errorMap, "NOT_FOUND", {
      value: undefined,
      enumerable: true,
    });
    const client = createContractClient(contract, { url: "https://example.com", logger });
    fetch.mockResolvedValue(Response.json(ERROR_BODY, { status: 404 }));
    const result = await client(INPUT);
    expect(isFailure(result) && result.error).toMatchObject({
      _tag: "http",
      downstreamStatus: 404,
      body: ERROR_BODY,
    });
  });

  it("ignores error declarations for a different HTTP status", async () => {
    const { client, fetch } = setupDeclaredError();
    fetch.mockResolvedValue(
      Response.json(ERROR_BODY, { status: 503, headers: { "retry-after": "15" } }),
    );
    const result = await client(INPUT);
    expect(isFailure(result) && result.error).toMatchObject({
      _tag: "http",
      downstreamStatus: 503,
      body: ERROR_BODY,
      headers: { "retry-after": "15" },
    });
  });

  it("rejects an oRPC wire envelope rather than treating its data as the HTTP body", async () => {
    const { client, fetch } = setup();
    fetch.mockResolvedValue(
      Response.json(
        {
          defined: true,
          code: "NOT_FOUND",
          status: 404,
          message: "Not found",
          data: ERROR_BODY,
        },
        { status: 404 },
      ),
    );
    const result = await client.workers.get(INPUT);
    expect(isFailure(result) && result.error._tag).toBe("responseValidation");
  });

  it("awaits asynchronous Standard Schema error validation", async () => {
    const { fetch, logger } = setup();
    const client = createContractClient(
      oc.errors({
        NOT_FOUND: {
          data: {
            "~standard": {
              version: 1,
              vendor: "test",
              validate: async () => ({ value: { parsed: true } }),
            },
          },
        },
      }),
      { url: "https://example.com", logger },
    );
    fetch.mockResolvedValue(Response.json({ raw: true }, { status: 404 }));
    const result = await client();
    expect(isFailure(result) && result.error).toMatchObject({
      _tag: "http",
      downstreamStatus: 404,
      body: { parsed: true },
    });
  });

  it("validates an empty 404 body", async () => {
    const { client, fetch } = setup();
    fetch.mockResolvedValue(new Response(null, { status: 404 }));
    const result = await client.workers.get(INPUT);
    expect(isFailure(result) && result.error._tag).toBe("responseValidation");
  });

  it("rejects redirects without reading their schema-valid body and accepts the same body on 200", async () => {
    const { client, fetch, logger, metrics } = setup();
    const response = Response.json(BODY, { status: 302, headers: { location: "/login" } });
    const text = vi.spyOn(response, "text");
    const formData = vi.spyOn(response, "formData");
    const clone = vi.spyOn(response, "clone");
    if (response.body === null) {
      throw new Error("Expected a response body");
    }
    const cancel = vi.spyOn(response.body, "cancel");
    fetch.mockResolvedValueOnce(response);
    const result = await client.workers.get(INPUT);
    expect(isFailure(result) && result.error).toMatchObject({
      _tag: "http",
      downstreamStatus: 302,
      headers: { location: "/login" },
      body: undefined,
    });
    expect(text).not.toHaveBeenCalled();
    expect(formData).not.toHaveBeenCalled();
    expect(clone).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledOnce();
    expect(response.bodyUsed).toBe(true);
    expect(await client.workers.get(INPUT)).toEqual(
      success({ ...BODY, createdAt: new Date(BODY.createdAt) }),
    );
    expect(logger.error).not.toHaveBeenCalled();
    expect(metrics.increment).not.toHaveBeenCalled();
  });

  it("returns a redirect without waiting for body cancellation to settle", async () => {
    const { client, fetch } = setup();
    const response = new Response("redirect body", {
      status: 302,
      headers: { location: "/login" },
    });
    if (response.body === null) {
      throw new Error("Expected a response body");
    }
    const cancel = vi.spyOn(response.body, "cancel").mockReturnValue(
      new Promise<void>(() => {
        // Never settles, as when a caller holds a clone of the stream.
      }),
    );
    fetch.mockResolvedValue(response);
    const result = await client.workers.get(INPUT);
    expect(isFailure(result) && result.error).toMatchObject({
      _tag: "http",
      downstreamStatus: 302,
    });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("lets a caller adapter see the redirect before cancellation, ignoring cancellation rejection", async () => {
    const response = new Response("redirect body", {
      status: 307,
      headers: { location: "/login" },
    });
    if (response.body === null) {
      throw new Error("Expected a response body");
    }
    const cancel = vi.spyOn(response.body, "cancel").mockRejectedValue(new Error("cancel failed"));
    const adapterInterceptors: NonNullable<
      NonNullable<ContractClientOptions["link"]>["adapterInterceptors"]
    > = [
      async ({ next }) => {
        const received = await next();
        expect(received).toBe(response);
        expect(received.status).toBe(307);
        expect(cancel).not.toHaveBeenCalled();
        return received;
      },
    ];
    const { client, fetch, logger, metrics } = setup({ link: { adapterInterceptors } });
    fetch.mockResolvedValue(response);
    const result = await client.workers.get(INPUT);
    expect(isFailure(result) && result.error).toMatchObject({
      _tag: "http",
      downstreamStatus: 307,
      headers: { location: "/login" },
      body: undefined,
    });
    expect(cancel).toHaveBeenCalledOnce();
    expect(adapterInterceptors).toHaveLength(1);
    expect(logger.error).not.toHaveBeenCalled();
    expect(metrics.increment).not.toHaveBeenCalled();
  });

  it("preserves repeated redirect headers in the standard HTTP error shape", async () => {
    const { client, fetch } = setup();
    const headers = new Headers();
    headers.append("set-cookie", "first=1");
    headers.append("set-cookie", "second=2");
    headers.append("set-cookie", "third=3");
    fetch.mockResolvedValue(new Response(null, { status: 302, headers }));
    const result = await client.workers.get(INPUT);
    expect(isFailure(result) && result.error).toMatchObject({
      _tag: "http",
      downstreamStatus: 302,
      headers: { "set-cookie": ["first=1", "second=2", "third=3"] },
    });
  });

  it("preserves independent HTTP failures for concurrent calls sharing frozen options and context", async () => {
    const context = Object.freeze({ token: "token" });
    const callOptions = Object.freeze({ context });
    const headers = vi.fn(({ context }: { context: { token: string } }) => ({
      authorization: context.token,
    }));
    const logger = { error: vi.fn() };
    const fetch = vi.fn<typeof globalThis.fetch>();
    vi.stubGlobal("fetch", fetch);
    const client = createContractClient<typeof CONTRACT, { token: string }>(CONTRACT, {
      url: "https://example.com",
      headers,
      logger,
    });
    let finishFirst: (() => void) | undefined;
    const firstResponse = new Response(
      new ReadableStream({
        start: (controller) => {
          controller.enqueue(new TextEncoder().encode(JSON.stringify(ERROR_BODY)));
          finishFirst = () => {
            controller.close();
          };
        },
      }),
      { status: 404, headers: { "content-type": "application/json", "x-request-id": "first" } },
    );
    fetch
      .mockResolvedValueOnce(firstResponse)
      .mockResolvedValueOnce(
        Response.json(ERROR_BODY, { status: 503, headers: { "x-request-id": "second" } }),
      );
    const first = client.workers.get(INPUT, callOptions);
    const second = await client.workers.get(INPUT, callOptions);
    finishFirst?.();
    const firstResult = await first;
    expect(isFailure(firstResult) && firstResult.error).toMatchObject({
      _tag: "http",
      downstreamStatus: 404,
      body: ERROR_BODY,
      headers: { "x-request-id": "first" },
    });
    expect(isFailure(second) && second.error).toMatchObject({
      _tag: "http",
      downstreamStatus: 503,
      body: ERROR_BODY,
      headers: { "x-request-id": "second" },
    });
    expect(Reflect.ownKeys(context)).toEqual(["token"]);
    expect(callOptions).toEqual({ context: { token: "token" } });
    expect(headers).toHaveBeenCalledTimes(2);
    expect(
      fetch.mock.calls.map(
        ([request]) => request instanceof Request && request.headers.get("authorization"),
      ),
    ).toEqual(["token", "token"]);
  });

  it("rejects invalid input before fetch and emits only sanitized validation telemetry", async () => {
    const { client, fetch, logger, metrics } = setup();
    const result = await client.workers.get({ ...INPUT, query: { limit: 1.5 } });
    expect(fetch).not.toHaveBeenCalled();
    expect(isFailure(result)).toBe(true);
    if (!isFailure(result)) {
      throw new Error("Expected failure");
    }
    expect(result.error).toBeInstanceOf(ContractClientRequestValidationError);
    expect(result.error).toMatchObject({
      _tag: "requestValidation",
      status: 500,
      validationIssues: [{ path: "query.limit", code: "invalid_type" }],
    });
    expect(result.error.cause).toBeInstanceOf(ORPCError);
    expect(result.error.cause).toMatchObject({
      code: "BAD_REQUEST",
      cause: expect.any(ValidationError),
    });
    expect(logger.error).toHaveBeenCalledExactlyOnceWith(
      ORPC_CLIENT_REQUEST_VALIDATION_FAILURE_LOG_MESSAGE,
      {
        ...TAGS,
        logContext: "ContractClient",
        issues: [{ code: "invalid_type", path: "query.limit" }],
      },
    );
    expect(metrics.increment).toHaveBeenCalledExactlyOnceWith(
      ORPC_CLIENT_REQUEST_VALIDATION_FAILURE_METRIC,
      1,
      TAGS,
    );
  });

  it.each(["request", "response"] as const)(
    "masks record data keys in %s validation errors and logs",
    async (direction) => {
      const privateKey = "patient@example.com";
      const schema = z.object({ body: z.record(z.number()) });
      const logger = { error: vi.fn() };
      const fetch = vi.fn().mockResolvedValue(Response.json({ body: { [privateKey]: "x" } }));
      vi.stubGlobal("fetch", fetch);
      const contract =
        direction === "request"
          ? oc.route({ method: "POST", path: "/", inputStructure: "detailed" }).input(schema)
          : oc.route({ method: "POST", path: "/" }).output(schema);
      const client = createContractClient(contract, {
        url: "https://example.com",
        logger,
      });
      // Invalid input intentionally bypasses the contract's static type.
      const result = await client({ body: { [privateKey]: "x" } } as unknown as z.input<
        typeof schema
      >);
      const issues = [{ path: "body.*", code: "invalid_type" }];
      expect(isFailure(result) && result.error).toMatchObject({
        _tag: direction === "request" ? "requestValidation" : "responseValidation",
        validationIssues: issues,
      });
      expect(logger.error.mock.calls[0]?.[1]).toHaveProperty("issues", issues);
      expect(JSON.stringify(logger.error.mock.calls)).not.toContain(privateKey);
      expect(
        JSON.stringify(
          isFailure(result) && "validationIssues" in result.error && result.error.validationIssues,
        ),
      ).not.toContain(privateKey);
    },
  );

  it("retains nested object, array and union branch field paths", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ profiles: [{ name: "x" }] })));
    const logger = { error: vi.fn() };
    const client = createContractClient(
      oc.output(
        z.object({
          profiles: z.array(
            z.union([z.object({ name: z.string().min(3) }), z.object({ id: z.string() })]),
          ),
        }),
      ),
      { url: "https://example.com", logger },
    );
    const result = await client();
    expect(isFailure(result) && result.error).toMatchObject({
      _tag: "responseValidation",
      validationIssues: [{ path: "profiles.0.name", code: "too_small" }],
    });
    expect(logger.error.mock.calls[0]?.[1]).toHaveProperty("issues", [
      { path: "profiles.0.name", code: "too_small" },
    ]);
  });

  it("sends input when request validation is disabled", async () => {
    const { client, fetch, logger, metrics } = setup({ validateRequest: false });
    expect(await client.workers.get({ ...INPUT, query: { limit: 1.5 } })).toEqual(
      success({ ...BODY, createdAt: new Date(BODY.createdAt) }),
    );
    expect(fetch).toHaveBeenCalledOnce();
    expect(logger.error).not.toHaveBeenCalled();
    expect(metrics.increment).not.toHaveBeenCalled();
  });

  it("returns response validation errors and never logs response values", async () => {
    const { client, fetch, logger, metrics } = setup();
    fetch.mockResolvedValue(Response.json({ createdAt: "private invalid date", name: 42 }));
    const result = await client.workers.get(INPUT);
    expect(isFailure(result)).toBe(true);
    if (!isFailure(result)) {
      throw new Error("Expected failure");
    }
    expect(result.error).toBeInstanceOf(ContractClientResponseValidationError);
    expect(result.error.cause).toBeInstanceOf(ValidationError);
    const issues = [
      { code: "invalid_date", path: "createdAt" },
      { code: "invalid_type", path: "name" },
    ];
    expect(result.error).toMatchObject({
      _tag: "responseValidation",
      status: 500,
      validationIssues: issues,
    });
    expect(logger.error).toHaveBeenCalledExactlyOnceWith(
      ORPC_CLIENT_RESPONSE_VALIDATION_FAILURE_LOG_MESSAGE,
      { ...TAGS, logContext: "ContractClient", issues },
    );
    expect(metrics.increment).toHaveBeenCalledExactlyOnceWith(
      ORPC_CLIENT_RESPONSE_VALIDATION_FAILURE_METRIC,
      1,
      TAGS,
    );
    expect(JSON.stringify(logger.error.mock.calls)).not.toContain("private invalid date");
    expect(JSON.stringify(logger.error.mock.calls)).not.toContain("42");
  });

  it.each([
    { name: "TimeoutError", reason: "timeout" },
    { name: "AbortError", reason: "aborted" },
  ])("returns $reason for $name with the original cause", async ({ name, reason }) => {
    const { client, fetch, logger, metrics } = setup();
    const cause = new DOMException("Request interrupted", name);
    fetch.mockRejectedValue(cause);
    const result = await client.workers.get(INPUT);
    expect(isFailure(result) && result.error).toBeInstanceOf(ContractClientTransportError);
    expect(isFailure(result) && result.error).toMatchObject({
      _tag: "transport",
      reason,
      cause,
    });
    expect(isFailure(result) && result.error.cause).toBe(cause);
    expect(logger.error).not.toHaveBeenCalled();
    expect(metrics.increment).not.toHaveBeenCalled();
  });

  it.each([
    { name: "AbortError", reason: "aborted", status: 200, wrapped: false },
    { name: "TimeoutError", reason: "timeout", status: 200, wrapped: false },
    { name: "AbortError", reason: "aborted", status: 503, wrapped: true },
    { name: "TimeoutError", reason: "timeout", status: 503, wrapped: true },
  ])(
    "returns $reason when HTTP $status body read fails with $name (wrapped: $wrapped)",
    async ({ name, reason, status, wrapped }) => {
      const { client, fetch, logger, metrics } = setup();
      const controller = new AbortController();
      const signal = name === "TimeoutError" ? AbortSignal.timeout(10) : controller.signal;
      const stream = new ReadableStream({
        start: (streamController) => {
          streamController.enqueue(new TextEncoder().encode('{"name":'));
          signal.addEventListener("abort", () => {
            streamController.error(
              wrapped ? new Error("read failed", { cause: signal.reason }) : signal.reason,
            );
          });
        },
        pull: () => {
          if (name === "AbortError") {
            controller.abort();
          }
        },
      });
      const response = new Response(stream, {
        status,
        headers: { "content-type": "application/json" },
      });
      const text = vi.spyOn(response, "text");
      fetch.mockResolvedValue(response);
      const result = await client.workers.get(INPUT, { signal });
      expect(isFailure(result) && result.error).toBeInstanceOf(ContractClientTransportError);
      expect(isFailure(result) && result.error).toMatchObject({
        _tag: "transport",
        reason,
        cause: { cause: { cause: wrapped ? { cause: signal.reason } : signal.reason } },
      });
      expect(text).toHaveBeenCalledOnce();
      expect(logger.error).not.toHaveBeenCalled();
      expect(metrics.increment).not.toHaveBeenCalled();
    },
  );

  it("bounds cause traversal even when an error has a cyclic cause", async () => {
    const { client, fetch } = setup();
    const cause = new Error("cyclic");
    cause.cause = cause;
    fetch.mockRejectedValue(cause);
    const result = await client.workers.get(INPUT);
    expect(isFailure(result) && result.error).toMatchObject({ _tag: "unexpected", cause });
  });

  it("preserves the fetch failure and its nested network code", async () => {
    const { client, fetch, logger, metrics } = setup();
    const cause = new TypeError("fetch failed", { cause: { code: "ECONNRESET" } });
    fetch.mockRejectedValue(cause);
    const result = await client.workers.get(INPUT);
    expect(isFailure(result) && result.error).toMatchObject({
      _tag: "transport",
      reason: "network",
      cause,
    });
    expect(isFailure(result) && result.error.cause).toBe(cause);
    expect(logger.error).not.toHaveBeenCalled();
    expect(metrics.increment).not.toHaveBeenCalled();
  });

  it.each([
    new Error("Unexpected status"),
    new TypeError("interceptor bug"),
    "non-error rejection",
  ])("preserves unexpected interceptor failures: %s", async (cause) => {
    const { client, fetch, logger, metrics } = setup({
      link: { adapterInterceptors: [vi.fn().mockRejectedValue(cause)] },
    });
    const result = await client.workers.get(INPUT);
    expect(isFailure(result) && result.error).toBeInstanceOf(ContractClientUnexpectedError);
    expect(isFailure(result) && result.error.cause).toBe(cause);
    expect(fetch).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
    expect(metrics.increment).not.toHaveBeenCalled();
  });

  it("works without metrics and omits undefined route tags", async () => {
    const logger = { error: vi.fn() };
    const client = createContractClient(CONTRACT, {
      url: "https://example.com",
      logger,
    });
    // The schema's static input type is bypassed to exercise runtime validation.
    const input = { names: [1] } as unknown as { names: string[] };
    const result = await client.defaultRoute(input);
    expect(isFailure(result) && result.error._tag).toBe("requestValidation");
    expect(logger.error).toHaveBeenCalledExactlyOnceWith(
      ORPC_CLIENT_REQUEST_VALIDATION_FAILURE_LOG_MESSAGE,
      {
        procedure: "defaultRoute",
        logContext: "ContractClient",
        issues: [{ code: "invalid_type", path: "names.0" }],
      },
    );
  });

  it("preserves interceptors, plugins, context and caller-owned arrays across clients", async () => {
    const interceptor = vi.fn<
      NonNullable<NonNullable<ContractClientOptions["link"]>["interceptors"]>[number]
    >(async ({ next }) => await next());
    const pluginInit = vi.fn();
    const link = {
      interceptors: [interceptor],
      plugins: [{ init: pluginInit }],
    } satisfies NonNullable<ContractClientOptions["link"]>;
    const { client } = setup({ link });
    expect(await client.workers.get(INPUT)).toHaveProperty("value");
    expect(interceptor).toHaveBeenCalledOnce();
    expect(pluginInit).toHaveBeenCalledOnce();
    expect(link.interceptors).toHaveLength(1);
    const { client: second } = setup({ link });
    await second.workers.get(INPUT);
    expect(interceptor).toHaveBeenCalledTimes(2);
  });

  it("preserves oRPC validation plugin ordering", () => {
    const request = new RequestValidationPlugin(CONTRACT);
    const response = new ResponseValidationPlugin(CONTRACT);
    expect("order" in request ? request.order : 0).toBe(0);
    expect(response.order).toBe(1_200_000);
  });

  it("accepts a contract procedure as the root and a procedure with no output schema", async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json("unvalidated output"));
    vi.stubGlobal("fetch", fetch);
    const client = createContractClient(oc.route({ method: "GET", path: "/" }), {
      url: "https://example.com",
      logger: { error: vi.fn() },
    });
    expect(await client()).toEqual(success("unvalidated output"));
  });

  it("supports exhaustive matchServiceResult handlers", async () => {
    const { client } = setup();
    expect(
      matchServiceResult(await client.workers.get(INPUT), {
        onSuccess: (value) => value.name,
        onError: {
          http: () => "http",
          requestValidation: () => "request",
          responseValidation: () => "response",
          transport: () => "transport",
          unexpected: () => "unexpected",
        },
      }),
    ).toBe("Test Worker");
  });

  it("returns a validation failure even when telemetry throws", async () => {
    const { client } = setup({
      logger: {
        error: () => {
          throw new Error("logger unavailable");
        },
      },
      metrics: {
        increment: () => {
          throw new Error("metrics unavailable");
        },
      },
    });
    expect(isFailure(await client.workers.get({ ...INPUT, query: { limit: 1.5 } }))).toBe(true);
  });

  it("sanitizes Standard Schema issues without messages or received values", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json("private response")));
    const logger = { error: vi.fn() };
    const contract = oc.route({ method: "GET", path: "/custom" }).output({
      "~standard": {
        version: 1,
        vendor: "test",
        validate: () => ({
          issues: [
            { message: "private message", path: [{ key: "records" }, 1, { key: "name" }] },
            { message: "private message", code: 42 },
            { message: "private message", code: "custom" },
          ],
        }),
      },
    });
    const client = createContractClient(contract, {
      url: "https://example.com",
      logger,
    });
    const result = await client();
    const issues = [{ path: "*.*.*" }, { path: "" }, { path: "", code: "custom" }];
    expect(isFailure(result) && result.error).toMatchObject({
      _tag: "responseValidation",
      validationIssues: issues,
    });
    expect(JSON.stringify(logger.error.mock.calls)).not.toContain("records");
    expect(logger.error).toHaveBeenCalledExactlyOnceWith(
      ORPC_CLIENT_RESPONSE_VALIDATION_FAILURE_LOG_MESSAGE,
      {
        procedure: "",
        method: "GET",
        path: "/custom",
        logContext: "ContractClient",
        issues,
      },
    );
  });

  it.each([null, "invalid router"])(
    "throws at construction for an invalid contract: %s",
    (invalid) => {
      const logger = { error: vi.fn() };
      expect(() =>
        // @ts-expect-error Invalid runtime contracts are intentionally outside the public type.
        createContractClient(invalid, {
          url: "https://example.com",
          logger,
        }),
      ).toThrow("Expected a contract router");
    },
  );
});

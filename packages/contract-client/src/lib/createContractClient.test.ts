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

  it("preserves procedure argument types, optional inputs, output types and typed context", async () => {
    const { client, fetch } = setup();
    expectTypeOf<Parameters<typeof client.workers.get>>().toEqualTypeOf<
      Parameters<ContractRouterClient<typeof CONTRACT>["workers"]["get"]>
    >();
    expectTypeOf<Parameters<typeof client.optional>>().toEqualTypeOf<
      Parameters<ContractRouterClient<typeof CONTRACT>["optional"]>
    >();
    expectTypeOf<Awaited<ReturnType<typeof client.workers.get>>>().toEqualTypeOf<
      ServiceResult<{ name: string; createdAt: Date }, ContractClientError>
    >();
    expectTypeOf<
      Parameters<ContractClient<typeof CONTRACT, { token: string }>["workers"]["get"]>
    >().toEqualTypeOf<
      Parameters<ContractRouterClient<typeof CONTRACT, { token: string }>["workers"]["get"]>
    >();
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
      const body = { errors: [{ detail: "private response", code: "downstream" }] };
      fetch.mockResolvedValue(Response.json(body, { status, headers: { "retry-after": "10" } }));
      const result = await client.workers.get(INPUT);
      expect(isFailure(result)).toBe(true);
      if (!isFailure(result)) {
        throw new Error("Expected failure");
      }
      expect(result.error).toBeInstanceOf(ContractClientHttpError);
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

  it.each([503, 429])("preserves HTTP %i when JSON cannot be decoded", async (status) => {
    const { client, fetch, logger, metrics } = setup();
    fetch.mockResolvedValue(
      new Response("<html>Service unavailable</html>", {
        status,
        headers: { "content-type": "application/json", "retry-after": "10" },
      }),
    );
    const result = await client.workers.get(INPUT);
    expect(isFailure(result) && result.error).toMatchObject({
      _tag: "http",
      downstreamStatus: status,
      body: undefined,
      headers: { "content-type": "application/json", "retry-after": "10" },
    });
    expect(logger.error).not.toHaveBeenCalled();
    expect(metrics.increment).not.toHaveBeenCalled();
  });

  it("preserves a received status below 200", async () => {
    const { client, fetch } = setup();
    fetch.mockResolvedValue(Response.error());
    const result = await client.workers.get(INPUT);
    expect(isFailure(result) && result.error).toMatchObject({
      _tag: "http",
      downstreamStatus: 0,
      headers: {},
      body: undefined,
    });
  });

  it("keeps malformed successful JSON unexpected and does not pre-read success bodies", async () => {
    const { client, fetch } = setup();
    const response = new Response("{", { headers: { "content-type": "application/json" } });
    const clone = vi.spyOn(response, "clone");
    const text = vi.spyOn(response, "text");
    fetch.mockResolvedValue(response);
    const result = await client.workers.get(INPUT);
    expect(isFailure(result) && result.error._tag).toBe("unexpected");
    expect(clone).not.toHaveBeenCalled();
    expect(text).toHaveBeenCalledOnce();
  });

  it("runs caller adapter interceptors and preserves their arrays", async () => {
    const adapterInterceptor = vi.fn<
      NonNullable<NonNullable<ContractClientOptions["link"]>["adapterInterceptors"]>[number]
    >(async ({ next }) => await next());
    const adapterInterceptors = [adapterInterceptor];
    const { client, fetch } = setup({ link: { adapterInterceptors } });
    fetch.mockResolvedValue(Response.json({ errors: [{ detail: "not found" }] }, { status: 404 }));
    const result = await client.workers.get(INPUT);
    expect(isFailure(result) && result.error).toMatchObject({
      _tag: "http",
      downstreamStatus: 404,
      body: { errors: [{ detail: "not found" }] },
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
      Response.json("unavailable", {
        status: 503,
        headers: { "retry-after": "10" },
      }),
    );
    const result = await client.workers.get(INPUT, { context: { original: true } });
    expect(isFailure(result) && result.error).toMatchObject({
      _tag: "http",
      downstreamStatus: 503,
      headers: { "retry-after": "10" },
      body: "unavailable",
    });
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
              if (!(cause instanceof ORPCError)) {
                throw cause;
              }
              throw new ORPCError("CONFLICT", {
                status: 409,
                data: "replaced",
                cause: cause.cause,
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
    expect(isFailure(result) && result.error).toMatchObject({
      _tag: "http",
      downstreamStatus: 409,
      body: "replaced",
      headers: undefined,
    });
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

  it.each([
    { data: undefined, body: undefined, headers: undefined },
    { data: null, body: null, headers: undefined },
    { data: "unavailable", body: "unavailable", headers: undefined },
    { data: {}, body: {}, headers: undefined },
    { data: { body: "unavailable" }, body: { body: "unavailable" }, headers: undefined },
    {
      data: { body: "unavailable", headers: {} },
      body: { body: "unavailable", headers: {} },
      headers: undefined,
    },
    {
      data: { body: "unavailable", headers: {}, status: 404 },
      body: { body: "unavailable", headers: {}, status: 404 },
      headers: undefined,
    },
    {
      data: { body: "unavailable", headers: { "retry-after": "10" }, status: 503 },
      body: "unavailable",
      headers: { "retry-after": "10" },
    },
  ])("retains the plain ORPCError fallback for $data", async ({ data, body, headers }) => {
    const cause = new ORPCError("SERVICE_UNAVAILABLE", { status: 503, data });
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
    expect(isFailure(result) && result.error).toMatchObject({
      _tag: "http",
      downstreamStatus: 503,
      body,
      headers,
      cause,
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    {
      name: "an empty JSON body",
      body: "",
      headers: { "content-type": "application/json" },
      expected: undefined,
    },
    {
      name: "a JSON body without content type",
      body: '{"error":true}',
      headers: {},
      expected: { error: true },
    },
    {
      name: "a plain text body",
      body: "unavailable",
      headers: { "content-type": "text/plain" },
      expected: "unavailable",
    },
  ])("preserves $name on HTTP errors", async ({ body, headers, expected }) => {
    const { client, fetch } = setup();
    const response = new Response(body, { status: 503, headers });
    if (!("content-type" in headers)) {
      response.headers.delete("content-type");
    }
    const text = vi.spyOn(response, "text");
    const clone = vi.spyOn(response, "clone");
    fetch.mockResolvedValue(response);
    const result = await client.workers.get(INPUT);
    expect(isFailure(result) && result.error).toMatchObject({
      _tag: "http",
      downstreamStatus: 503,
      body: expected,
    });
    expect(text).toHaveBeenCalledOnce();
    expect(clone).not.toHaveBeenCalled();
  });

  it("preserves file responses without interpreting their JSON content type", async () => {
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
    expect(isFailure(result) && result.error).toMatchObject({
      _tag: "http",
      downstreamStatus: 503,
      body: expect.any(File),
    });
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
    expect(isFailure(result) && result.error).toMatchObject({
      _tag: "http",
      downstreamStatus: 503,
      body: { error: "unavailable" },
    });
    expect(formData).toHaveBeenCalledOnce();
    expect(deserialize).toHaveBeenCalledOnce();
    expect(clone).not.toHaveBeenCalled();
  });

  it("keeps the status when a multipart HTTP error body is malformed", async () => {
    const { client, fetch } = setup();
    fetch.mockResolvedValue(
      new Response("invalid multipart", {
        status: 503,
        headers: { "content-type": "multipart/form-data" },
      }),
    );
    const result = await client.workers.get(INPUT);
    expect(isFailure(result) && result.error).toMatchObject({
      _tag: "http",
      downstreamStatus: 503,
      body: undefined,
    });
  });

  it.each([
    { "content-type": "application/json" },
    { "content-type": "multipart/form-data" },
    { "content-type": "text/plain" },
    { "content-type": "application/octet-stream" },
    { "content-type": "application/json", "content-disposition": "attachment; filename=error" },
  ])("keeps the status when an HTTP error body with %o is unreadable", async (headers) => {
    const { client, fetch } = setup();
    const stream = new ReadableStream({
      start: (controller) => {
        controller.error(new Error("unreadable"));
      },
    });
    fetch.mockResolvedValue(new Response(stream, { status: 503, headers }));
    const result = await client.workers.get(INPUT);
    expect(isFailure(result) && result.error).toMatchObject({
      _tag: "http",
      downstreamStatus: 503,
      body: undefined,
      headers,
    });
  });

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
      expect(isFailure(result) && result.error).toMatchObject({
        _tag: "http",
        downstreamStatus: 503,
      });
      expect(clone).not.toHaveBeenCalled();
      expect(text).toHaveBeenCalledTimes(contentType === "multipart/form-data" ? 0 : 1);
      expect(formData).toHaveBeenCalledTimes(contentType === "multipart/form-data" ? 1 : 0);
    },
  );

  it("returns an event iterator without calling text or formData on an HTTP error", async () => {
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
    expect(isFailure(result) && result.error).toMatchObject({
      _tag: "http",
      downstreamStatus: 503,
      body: { next: expect.any(Function), [Symbol.asyncIterator]: expect.any(Function) },
    });
    expect(clone).not.toHaveBeenCalled();
    expect(text).not.toHaveBeenCalled();
    expect(formData).not.toHaveBeenCalled();
  });

  it.each([
    {
      name: "matching",
      data: { at: "2026-01-02T03:04:05.000Z" },
      defined: false,
      expectedDefined: true,
      expectedBody: { at: new Date("2026-01-02T03:04:05.000Z") },
    },
    {
      name: "non-matching",
      data: { at: "not-a-date" },
      defined: true,
      expectedDefined: false,
      expectedBody: { at: "not-a-date" },
    },
  ])(
    "preserves the HTTP marker when validation rebuilds a $name declared error",
    async ({ data, defined, expectedDefined, expectedBody }) => {
      const { client, fetch, logger, metrics } = setupDeclaredError();
      const deserialize = vi.spyOn(StandardOpenAPISerializer.prototype, "deserialize");
      const body = { defined, code: "NOT_FOUND", status: 404, message: "Not found", data };
      const response = Response.json(body, {
        status: 404,
        headers: { "x-request-id": "request-123" },
      });
      const text = vi.spyOn(response, "text");
      fetch.mockResolvedValue(response);
      const result = await client(INPUT);
      expect(isFailure(result) && result.error).toMatchObject({
        _tag: "http",
        downstreamStatus: 404,
        headers: { "x-request-id": "request-123" },
        body: expectedBody,
        cause: {
          code: "NOT_FOUND",
          message: "Not found",
          status: 404,
          defined: expectedDefined,
          data: expectedBody,
          cause: expect.any(DownstreamHttpError),
        },
      });
      expect(isFailure(result) && result.error.cause).toBeInstanceOf(ORPCError);
      expect(isFailure(result) && result.error.cause).toMatchObject({
        cause: {
          status: 404,
          headers: { "x-request-id": "request-123" },
          body,
        },
      });
      expect(text).toHaveBeenCalledOnce();
      expect(deserialize).toHaveBeenCalledOnce();
      expect(logger.error).not.toHaveBeenCalled();
      expect(metrics.increment).not.toHaveBeenCalled();
    },
  );

  it("does not validate a declared 404 error when the real HTTP status is 503", async () => {
    const { client, fetch } = setupDeclaredError();
    const data = { at: "2026-01-02T03:04:05.000Z" };
    fetch.mockResolvedValue(
      Response.json(
        { defined: true, code: "NOT_FOUND", status: 404, message: "Not found", data },
        { status: 503, headers: { "retry-after": "15" } },
      ),
    );
    const result = await client(INPUT);
    expect(isFailure(result) && result.error).toMatchObject({
      _tag: "http",
      downstreamStatus: 503,
      headers: { "retry-after": "15" },
      body: data,
      cause: {
        status: 503,
        defined: false,
        data,
        cause: expect.any(DownstreamHttpError),
      },
    });
  });

  it("keeps a JSON:API body on a procedure that declares NOT_FOUND", async () => {
    const { client, fetch } = setupDeclaredError();
    const body = { errors: [{ detail: "not found" }] };
    fetch.mockResolvedValue(
      Response.json(body, { status: 404, headers: { "x-request-id": "request-123" } }),
    );
    const result = await client(INPUT);
    expect(isFailure(result) && result.error).toMatchObject({
      _tag: "http",
      downstreamStatus: 404,
      headers: { "x-request-id": "request-123" },
      body,
      cause: {
        code: "NOT_FOUND",
        defined: false,
        cause: expect.any(DownstreamHttpError),
      },
    });
  });

  it("keeps declared oRPC error data as the body when no HTTP envelope exists", async () => {
    const { client, fetch } = setup();
    const body = { errors: [{ detail: "not found" }] };
    fetch.mockResolvedValue(
      Response.json(
        { defined: true, code: "NOT_FOUND", status: 404, message: "Not found", data: body },
        { status: 404 },
      ),
    );
    const result = await client.workers.get(INPUT);
    expect(isFailure(result) && result.error).toMatchObject({
      _tag: "http",
      downstreamStatus: 404,
      body,
      headers: { "content-type": "application/json" },
    });
  });

  it.each([404, 503])("uses HTTP %i over the declared oRPC error status", async (status) => {
    const { client, fetch } = setup();
    const data = { status: 404, headers: {}, body: "missing", resource: "worker" };
    fetch.mockResolvedValue(
      Response.json(
        { defined: true, code: "NOT_FOUND", status: 404, message: "Not found", data },
        { status, headers: { "x-request-id": "request-123" } },
      ),
    );
    const result = await client.workers.get(INPUT);
    expect(isFailure(result) && result.error).toMatchObject({
      _tag: "http",
      downstreamStatus: status,
      body: data,
      headers: { "x-request-id": "request-123" },
      cause: { status },
    });
  });

  it.each([429, undefined])(
    "keeps Retry-After on declared oRPC errors with status %s",
    async (status) => {
      const { client, fetch } = setup();
      fetch.mockResolvedValue(
        Response.json(
          {
            defined: true,
            code: "TOO_MANY_REQUESTS",
            status,
            message: "Try later",
            data: { retry: true },
          },
          { status: 429, headers: { "Retry-After": "15" } },
        ),
      );
      const result = await client.workers.get(INPUT);
      expect(isFailure(result) && result.error).toMatchObject({
        _tag: "http",
        downstreamStatus: 429,
        headers: { "retry-after": "15" },
        body: { retry: true },
      });
    },
  );

  it("rejects redirects without reading their schema-valid body and accepts the same body on 200", async () => {
    const { client, fetch, logger, metrics } = setup();
    const response = Response.json(BODY, { status: 302, headers: { location: "/login" } });
    const text = vi.spyOn(response, "text");
    const formData = vi.spyOn(response, "formData");
    const clone = vi.spyOn(response, "clone");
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
    expect(response.bodyUsed).toBe(false);
    expect(await client.workers.get(INPUT)).toEqual(
      success({ ...BODY, createdAt: new Date(BODY.createdAt) }),
    );
    expect(logger.error).not.toHaveBeenCalled();
    expect(metrics.increment).not.toHaveBeenCalled();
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
          controller.enqueue(new TextEncoder().encode('"missing"'));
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
        Response.json("unavailable", { status: 503, headers: { "x-request-id": "second" } }),
      );
    const first = client.workers.get(INPUT, callOptions);
    const second = await client.workers.get(INPUT, callOptions);
    finishFirst?.();
    const firstResult = await first;
    expect(isFailure(firstResult) && firstResult.error).toMatchObject({
      _tag: "http",
      downstreamStatus: 404,
      body: "missing",
      headers: { "x-request-id": "first" },
    });
    expect(isFailure(second) && second.error).toMatchObject({
      _tag: "http",
      downstreamStatus: 503,
      body: "unavailable",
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
    { name: "AbortError", reason: "aborted" },
    { name: "TimeoutError", reason: "timeout" },
  ])(
    "returns $reason when a 2xx body read fails mid-stream with $name",
    async ({ name, reason }) => {
      const { client, fetch, logger, metrics } = setup();
      const controller = new AbortController();
      const signal = name === "TimeoutError" ? AbortSignal.timeout(10) : controller.signal;
      const stream = new ReadableStream({
        start: (streamController) => {
          streamController.enqueue(new TextEncoder().encode('{"name":'));
          signal.addEventListener("abort", () => {
            streamController.error(signal.reason);
          });
        },
        pull: () => {
          if (name === "AbortError") {
            controller.abort();
          }
        },
      });
      const response = new Response(stream, { headers: { "content-type": "application/json" } });
      const text = vi.spyOn(response, "text");
      fetch.mockResolvedValue(response);
      const result = await client.workers.get(INPUT, { signal });
      expect(isFailure(result) && result.error).toBeInstanceOf(ContractClientTransportError);
      expect(isFailure(result) && result.error).toMatchObject({
        _tag: "transport",
        reason,
        cause: { cause: signal.reason },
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

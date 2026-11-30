import {
  isFailure,
  matchServiceResult,
  type ServiceResult,
  success,
} from "@clipboard-health/util-ts";
import { ORPCError } from "@orpc/client";
import { type ContractRouterClient, oc, ValidationError } from "@orpc/contract";
import { RequestValidationPlugin, ResponseValidationPlugin } from "@orpc/contract/plugins";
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
  target: "backend-main",
  procedure: "workers.get",
  method: "GET",
  path: "/workers/{workerId}",
};

afterEach(() => {
  vi.unstubAllGlobals();
});

function setup(options: Partial<ContractClientOptions> = {}) {
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json(BODY));
  vi.stubGlobal("fetch", fetch);
  const logger = { error: vi.fn() };
  const metrics = { increment: vi.fn() };
  const client = createContractClient(CONTRACT, {
    target: "backend-main",
    url: "https://example.com",
    logger,
    metrics,
    ...options,
  });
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
      expect(result.error.message).toBe(
        `[${code}]: backend-main workers.get responded with ${status}`,
      );
      expect(result.error.cause).toBeInstanceOf(ORPCError);
      expect(logger.error).not.toHaveBeenCalled();
      expect(metrics.increment).not.toHaveBeenCalled();
    },
  );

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
      headers: undefined,
    });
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
      target: "backend-main",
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
        target: "backend-main",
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
      target: "backend-main",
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
      target: "backend-main",
      url: "https://example.com",
      logger,
    });
    const result = await client();
    const issues = [{ path: "records.1.name" }, { path: "" }, { path: "", code: "custom" }];
    expect(isFailure(result) && result.error).toMatchObject({
      _tag: "responseValidation",
      validationIssues: issues,
    });
    expect(logger.error).toHaveBeenCalledExactlyOnceWith(
      ORPC_CLIENT_RESPONSE_VALIDATION_FAILURE_LOG_MESSAGE,
      {
        target: "backend-main",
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
          target: "backend-main",
          url: "https://example.com",
          logger,
        }),
      ).toThrow("Expected a contract router");
    },
  );
});

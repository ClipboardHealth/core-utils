import { isFailure, success } from "@clipboard-health/util-ts";
import { oc } from "@orpc/contract";
import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import { z } from "zod/v3";
import { z as z4 } from "zod/v4";

import {
  type ContractClientError,
  type ContractClientOptions,
  createContractClient,
  ORPC_CLIENT_RESPONSE_VALIDATION_FAILURE_LOG_MESSAGE,
} from "../index";

import { DownstreamHttpError } from "./internal/preserveHttpError";

const SENTINEL = "RAW_RESPONSE_SENTINEL";
const CONTRACT = oc
  .route({ path: "/link" })
  .output(z.string().transform((value) => new URL(value)))
  .errors({ NOT_FOUND: {} });

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function setup(link?: ContractClientOptions["link"]) {
  const fetch = vi.fn<typeof globalThis.fetch>();
  vi.stubGlobal("fetch", fetch);
  const logger = { error: vi.fn(), warn: vi.fn() };
  const metrics = { increment: vi.fn() };
  const client = createContractClient(CONTRACT, {
    url: "https://example.com",
    logger,
    metrics,
    ...(link === undefined ? {} : { link }),
  });
  return { client, fetch, logger, metrics };
}

function wrapFailures(
  wrap: (cause: unknown) => Error,
): NonNullable<NonNullable<ContractClientOptions["link"]>["interceptors"]> {
  return [
    async ({ next }) => {
      try {
        return await next();
      } catch (cause) {
        throw wrap(cause);
      }
    },
  ];
}

/** Every value reachable through own properties, including non-enumerable ones. */
function reachable(root: unknown): unknown[] {
  const pending = [root];
  const seen = new Set<unknown>();
  while (pending.length > 0) {
    const current = pending.pop();
    if (typeof current === "object" && current !== null && !seen.has(current)) {
      seen.add(current);
      for (const key of Reflect.ownKeys(current)) {
        pending.push(Reflect.getOwnPropertyDescriptor(current, key)?.value);
      }
    }
    seen.add(current);
  }
  return [...seen];
}

function expectNoResponseData(value: unknown) {
  const values = reachable(value);
  expect(values.some((item) => item instanceof DownstreamHttpError)).toBe(false);
  expect(values.filter((item) => typeof item === "string" && item.includes(SENTINEL))).toEqual([]);
}

class CallerError extends Error {
  public constructor(
    message: string,
    public readonly details: Record<string, unknown>,
  ) {
    super(message);
  }
}

describe("createContractClient failures", () => {
  it("returns and logs only verified paths and codes for invalid v4 responses", async () => {
    const { fetch, logger, metrics } = setup();
    const output = z4.object({
      data: z4.array(z4.record(z4.string(), z4.object({ amount: z4.number({ error: SENTINEL }) }))),
    });
    const client = createContractClient(oc.output(output), {
      url: "https://example.com",
      logger,
      metrics,
    });
    fetch.mockResolvedValue(Response.json({ data: [{ [SENTINEL]: { amount: SENTINEL } }] }));

    const result = await client();
    const issues = [{ path: "data.0.*.amount", code: "invalid_type" }];
    expect(isFailure(result) && result.error).toMatchObject({
      _tag: "responseValidation",
      validationIssues: issues,
    });
    expect(logger.error).toHaveBeenCalledWith(
      ORPC_CLIENT_RESPONSE_VALIDATION_FAILURE_LOG_MESSAGE,
      expect.objectContaining({ issues }),
    );
    expectNoResponseData([result, logger.error.mock.calls, metrics.increment.mock.calls]);
  });

  it.each([200, 302])(
    "returns response validation when an output transform throws on HTTP %i",
    async (status) => {
      const { client, fetch, logger, metrics } = setup();
      fetch.mockResolvedValue(Response.json(SENTINEL, { status }));
      const result = await client();
      const issues = [{ path: "", code: "schema_validation_threw" }];
      expect(isFailure(result) && result.error).toMatchObject({
        _tag: "responseValidation",
        downstreamStatus: undefined,
        validationIssues: issues,
        cause: undefined,
      });
      expect(logger.error).toHaveBeenCalledExactlyOnceWith(
        ORPC_CLIENT_RESPONSE_VALIDATION_FAILURE_LOG_MESSAGE,
        { procedure: "", path: "/link", logContext: "ContractClient", issues },
      );
      expect(
        JSON.stringify([result, logger.error.mock.calls, metrics.increment.mock.calls]),
      ).not.toContain(SENTINEL);

      fetch.mockResolvedValue(Response.json("https://example.com/next", { status }));
      expect(await client()).toEqual(success(new URL("https://example.com/next")));
    },
  );

  it("removes internal HTTP errors from an interceptor's AggregateError entries", async () => {
    const { client, fetch } = setup({
      interceptors: wrapFailures(
        (cause) => new AggregateError([cause, "caller detail"], "caller interceptor failed"),
      ),
    });
    fetch.mockResolvedValue(Response.json({ errors: [{ detail: SENTINEL }] }, { status: 404 }));
    const result = await client();
    const cause = isFailure(result) ? result.error.cause : undefined;
    expect(isFailure(result) && result.error._tag).toBe("unexpected");
    expect(cause).toBeInstanceOf(AggregateError);
    expect(cause).toMatchObject({
      message: "caller interceptor failed",
      errors: [undefined, "caller detail"],
    });
  });

  it("removes internal HTTP errors nested in an interceptor error's plain objects", async () => {
    const context = { requestId: "request-123" };
    const at = new Date(0);
    const { client, fetch } = setup({
      interceptors: wrapFailures(
        (cause) => new CallerError("caller failed", { context, at, originalError: cause }),
      ),
    });
    fetch.mockResolvedValue(Response.json({ errors: [{ detail: SENTINEL }] }, { status: 404 }));
    const result = await client();
    const cause = isFailure(result) ? result.error.cause : undefined;
    expect(cause).toBeInstanceOf(CallerError);
    const { details } = cause as CallerError;
    expect(details).toEqual({ context, at, originalError: undefined });
    expect(details["context"]).toBe(context);
    expect(details["at"]).toBe(at);
    expectNoResponseData(result);
  });

  it("removes internal HTTP errors from nested arrays in AggregateError entries", async () => {
    const { client, fetch } = setup({
      interceptors: wrapFailures(
        (cause) => new AggregateError([[cause, "caller detail"]], "caller interceptor failed"),
      ),
    });
    fetch.mockResolvedValue(Response.json({ errors: [{ detail: SENTINEL }] }, { status: 404 }));
    const result = await client();
    expect(isFailure(result) && result.error.cause).toMatchObject({
      errors: [[undefined, "caller detail"]],
    });
    expectNoResponseData(result);
  });

  it("keeps cycles in rebuilt interceptor details without their internal HTTP error", async () => {
    const { client, fetch } = setup({
      interceptors: wrapFailures((cause) => {
        const details: Record<string, unknown> = { originalError: cause };
        details["self"] = details;
        const error = new CallerError("caller failed", details);
        details["error"] = error;
        return error;
      }),
    });
    fetch.mockResolvedValue(Response.json({ errors: [{ detail: SENTINEL }] }, { status: 404 }));
    const result = await client();
    const cause = isFailure(result) ? (result.error.cause as CallerError) : undefined;
    expect(cause?.details["self"]).toBe(cause?.details);
    expect(cause?.details["error"]).toBe(cause);
    expectNoResponseData(result);
  });

  it("keeps accessor properties and other class instances unchanged, as documented", async () => {
    const holder = new Map<string, unknown>();
    const { client, fetch } = setup({
      interceptors: wrapFailures((cause) => {
        holder.set("originalError", cause);
        const error = new CallerError("caller failed", { holder, originalError: cause });
        Object.defineProperty(error, "originalError", { get: () => cause, enumerable: true });
        return error;
      }),
    });
    fetch.mockResolvedValue(Response.json({ errors: [] }, { status: 404 }));
    const result = await client();
    const cause = isFailure(result) ? (result.error.cause as CallerError) : undefined;
    expect(cause).toBeInstanceOf(CallerError);
    expect(cause?.details).toEqual({ holder, originalError: undefined });
    expect(cause?.details["holder"]).toBe(holder);
    expect(holder.get("originalError")).toBeInstanceOf(DownstreamHttpError);
    expect(Reflect.getOwnPropertyDescriptor(cause ?? {}, "originalError")?.get).toBeDefined();
    expect(Reflect.get(cause ?? {}, "originalError")).toBeInstanceOf(DownstreamHttpError);
  });

  it("returns unexpected without a cause when inspecting an interceptor error throws", async () => {
    const thrown = new Error("caller interceptor failed");
    Object.defineProperty(thrown, "cause", {
      get: () => {
        throw new Error("cause getter failed");
      },
    });
    const { client, fetch } = setup({ interceptors: wrapFailures(() => thrown) });
    fetch.mockResolvedValue(Response.json({ errors: [] }, { status: 404 }));
    const result = await client();
    expect(isFailure(result) && result.error).toMatchObject({
      _tag: "unexpected",
      cause: undefined,
    });
  });

  it("infers declared HTTP errors from each member of a union error map", () => {
    type UnionHttpError = Extract<
      ContractClientError<{ NOT_FOUND: { status: 404 } } | { CONFLICT: { status: 409 } }>,
      { _tag: "http" }
    >;
    expectTypeOf<UnionHttpError["downstreamStatus"]>().toEqualTypeOf<404 | 409>();
  });
});

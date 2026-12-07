import { isFailure, success } from "@clipboard-health/util-ts";
import { oc } from "@orpc/contract";
import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import { z } from "zod";

import {
  type ContractClientError,
  type ContractClientOptions,
  createContractClient,
  ORPC_CLIENT_RESPONSE_VALIDATION_FAILURE_LOG_MESSAGE,
} from "../index";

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

describe("createContractClient failures", () => {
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

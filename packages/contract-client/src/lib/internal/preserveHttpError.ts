import { type ClientContext, isORPCErrorJson, ORPCError } from "@orpc/client";
import {
  getMalformedResponseErrorCode,
  type StandardLinkClientInterceptorOptions,
} from "@orpc/client/standard";
import { fillORPCErrorJsonStatus } from "@orpc/openapi-client/standard";
import { type OpenAPILinkOptions } from "@orpc/openapi-client/fetch";

type ClientInterceptor<TContext extends ClientContext> = NonNullable<
  OpenAPILinkOptions<TContext>["clientInterceptors"]
>[number];
type LazyResponse = Awaited<ReturnType<ClientInterceptor<ClientContext>>>;

export class DownstreamHttpError extends Error {
  public readonly status: number;
  public readonly headers: LazyResponse["headers"];
  public readonly body: unknown;
  public readonly bodySource: "errorData" | "responseBody";
  /** Set only when reading the body failed, the one case oRPC wraps in its parse error. */
  public readonly fromBodyRead: boolean;

  public constructor(parameters: {
    response: Pick<LazyResponse, "status" | "headers">;
    body: unknown;
    bodySource?: "errorData" | "responseBody";
    fromBodyRead?: boolean;
    cause?: unknown;
  }) {
    super("Downstream HTTP response failed", { cause: parameters.cause });
    this.status = parameters.response.status;
    this.headers = parameters.response.headers;
    this.body = parameters.body;
    this.bodySource = parameters.bodySource ?? "responseBody";
    this.fromBodyRead = parameters.fromBodyRead ?? false;
  }
}

/** Receives the body after oRPC has read and deserialized it. */
export function decodeHttpError(
  deserialized: unknown,
  response: LazyResponse,
): ORPCError<string, unknown> {
  const errorJson = fillORPCErrorJsonStatus(deserialized, response.status);
  if (isORPCErrorJson(errorJson)) {
    return new ORPCError(errorJson.code, {
      ...errorJson,
      status: response.status,
      cause: new DownstreamHttpError({ response, body: deserialized, bodySource: "errorData" }),
    });
  }
  return new ORPCError(getMalformedResponseErrorCode(response.status), {
    status: response.status,
    data: { ...response, body: deserialized },
    cause: new DownstreamHttpError({ response, body: deserialized }),
  });
}

/** Preserves redirects and body read failures that do not reach the codec's error decoder. */
export async function preserveHttpError<TContext extends ClientContext>(
  options: StandardLinkClientInterceptorOptions<TContext> & {
    next: () => Promise<LazyResponse>;
  },
): Promise<LazyResponse> {
  const response = await options.next();
  if (response.status >= 200 && response.status < 300) {
    return response;
  }
  if (response.status >= 300 && response.status < 400) {
    throw new DownstreamHttpError({ response, body: undefined });
  }
  const { body } = response;
  response.body = async () => {
    try {
      return await body();
    } catch (cause) {
      throw new DownstreamHttpError({ response, body: undefined, fromBodyRead: true, cause });
    }
  };
  return response;
}

/** Accepts only the HTTP error itself, or oRPC's immediate parse wrapper around a failed body read. */
export function findDownstreamHttpError(cause: unknown): DownstreamHttpError | undefined {
  if (cause instanceof DownstreamHttpError) {
    return cause;
  }
  if (
    cause instanceof Error &&
    cause.constructor === Error &&
    cause.message ===
      "Cannot parse response body, please check the response body and content-type." &&
    cause.cause instanceof DownstreamHttpError &&
    cause.cause.fromBodyRead
  ) {
    return cause.cause;
  }
  return undefined;
}

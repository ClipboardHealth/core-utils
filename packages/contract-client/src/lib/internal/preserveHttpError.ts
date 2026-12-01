import { type ClientContext, isORPCErrorJson } from "@orpc/client";
import { type StandardLinkClientInterceptorOptions } from "@orpc/client/standard";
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

  public constructor(parameters: {
    response: Pick<LazyResponse, "status" | "headers">;
    body: unknown;
    cause?: unknown;
  }) {
    super("Downstream HTTP response failed", { cause: parameters.cause });
    this.status = parameters.response.status;
    this.headers = parameters.response.headers;
    this.body = parameters.body;
  }
}

/** Receives the body after oRPC has read and deserialized it. */
export function decodeHttpError(deserialized: unknown, response: LazyResponse): never {
  const errorJson = fillORPCErrorJsonStatus(deserialized, response.status);
  throw new DownstreamHttpError({
    response,
    body: isORPCErrorJson(errorJson) ? errorJson.data : deserialized,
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
      throw new DownstreamHttpError({ response, body: undefined, cause });
    }
  };
  return response;
}

/** Accepts only the HTTP error itself or oRPC's immediate body parse wrapper. */
export function findDownstreamHttpError(cause: unknown): DownstreamHttpError | undefined {
  if (cause instanceof DownstreamHttpError) {
    return cause;
  }
  if (
    cause instanceof Error &&
    cause.constructor === Error &&
    cause.message ===
      "Cannot parse response body, please check the response body and content-type." &&
    cause.cause instanceof DownstreamHttpError
  ) {
    return cause.cause;
  }
  return undefined;
}

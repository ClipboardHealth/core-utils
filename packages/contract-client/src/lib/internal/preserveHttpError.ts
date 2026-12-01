import { isNil } from "@clipboard-health/util-ts";
import { type ClientContext } from "@orpc/client";
import { type StandardLinkClientInterceptorOptions } from "@orpc/client/standard";
import { type OpenAPILinkOptions } from "@orpc/openapi-client/fetch";

type ClientInterceptor<TContext extends ClientContext> = NonNullable<
  OpenAPILinkOptions<TContext>["clientInterceptors"]
>[number];
type AdapterInterceptor<TContext extends ClientContext> = NonNullable<
  OpenAPILinkOptions<TContext>["adapterInterceptors"]
>[number];
type LazyResponse = Awaited<ReturnType<ClientInterceptor<ClientContext>>>;

export class DownstreamHttpError extends Error {
  public readonly status: number;
  public readonly headers: LazyResponse["headers"];
  public readonly body: unknown;
  /** Set only when reading the body failed, the one case oRPC wraps in its parse error. */
  public readonly fromBodyRead: boolean;

  public constructor(parameters: {
    response: Pick<LazyResponse, "status" | "headers">;
    body: unknown;
    fromBodyRead?: boolean;
    cause?: unknown;
  }) {
    super("Downstream HTTP response failed", { cause: parameters.cause });
    this.status = parameters.response.status;
    this.headers = parameters.response.headers;
    this.body = parameters.body;
    this.fromBodyRead = parameters.fromBodyRead ?? false;
  }
}

/** Receives the body after oRPC has read and deserialized it. */
export function decodeHttpError(deserialized: unknown, response: LazyResponse): never {
  throw new DownstreamHttpError({ response, body: deserialized });
}

/** Releases redirects before the fetch adapter replaces their body with a lazy reader. */
export async function preserveRedirect<TContext extends ClientContext>(
  options: Parameters<AdapterInterceptor<TContext>>[0],
): Promise<Response> {
  const response = await options.next();
  if (response.status >= 300 && response.status < 400) {
    // Not awaited: a caller's clone can hold cancellation pending, and its outcome doesn't change the failure.
    void response.body?.cancel().catch(() => undefined);
    const headers: LazyResponse["headers"] = {};
    response.headers.forEach((value, key) => {
      const previous = headers[key];
      headers[key] = isNil(previous)
        ? value
        : [...(Array.isArray(previous) ? previous : [previous]), value];
    });
    throw new DownstreamHttpError({
      response: { status: response.status, headers },
      body: undefined,
    });
  }
  return response;
}

/** Preserves body read failures that do not reach the codec's error decoder. */
export async function preserveHttpError<TContext extends ClientContext>(
  options: StandardLinkClientInterceptorOptions<TContext> & {
    next: () => Promise<LazyResponse>;
  },
): Promise<LazyResponse> {
  const response = await options.next();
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

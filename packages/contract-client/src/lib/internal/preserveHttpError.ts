import { type ClientContext, isORPCErrorStatus } from "@orpc/client";
import { type StandardLinkClientInterceptorOptions } from "@orpc/client/standard";
import { type OpenAPILinkOptions } from "@orpc/openapi-client/fetch";

type ClientInterceptor<TContext extends ClientContext> = NonNullable<
  OpenAPILinkOptions<TContext>["clientInterceptors"]
>[number];
type LazyResponse = Awaited<ReturnType<ClientInterceptor<ClientContext>>>;

export class ResponseDecodeError extends Error {
  public readonly status: number;
  public readonly headers: LazyResponse["headers"];

  public constructor(parameters: { response: LazyResponse; cause: unknown }) {
    const { response, cause } = parameters;
    super("Cannot read HTTP error response body", { cause });
    this.status = response.status;
    this.headers = response.headers;
  }
}

/**
 * oRPC reads a non-2xx body before it builds an `ORPCError`, so a body that fails to read or parse
 * would lose the status. Wrapping the lazy body keeps the status without reading the body early.
 */
export async function preserveHttpError<TContext extends ClientContext>(
  options: StandardLinkClientInterceptorOptions<TContext> & {
    next: () => Promise<LazyResponse>;
  },
): Promise<LazyResponse> {
  const response = await options.next();
  if (!isORPCErrorStatus(response.status)) {
    return response;
  }
  const { body } = response;
  response.body = async () => {
    try {
      return await body();
    } catch (cause) {
      throw new ResponseDecodeError({ response, cause });
    }
  };
  return response;
}

/** oRPC wraps body read failures in its own `Error`, so look through the cause chain. */
export function findResponseDecodeError(error: unknown): ResponseDecodeError | undefined {
  let current = error;
  for (let depth = 0; depth < MAX_CAUSE_DEPTH && current instanceof Error; depth += 1) {
    if (current instanceof ResponseDecodeError) {
      return current;
    }
    current = current.cause;
  }
  return undefined;
}

const MAX_CAUSE_DEPTH = 3;

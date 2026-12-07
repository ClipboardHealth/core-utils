import { isNil } from "@clipboard-health/util-ts";
import { type ClientContext } from "@orpc/client";
import { type StandardLinkClientInterceptorOptions } from "@orpc/client/standard";
import { ValidationError } from "@orpc/contract";
import { type OpenAPILinkOptions } from "@orpc/openapi-client/fetch";

type ClientInterceptor<TContext extends ClientContext> = NonNullable<
  OpenAPILinkOptions<TContext>["clientInterceptors"]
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

/**
 * Removes internal response data while retaining caller-owned error context. Errors with nothing to
 * remove keep their identity; a rewritten wrapper keeps its prototype and own properties.
 */
export function sanitizeResponseCause(cause: unknown): unknown {
  return rebuildWithoutResponseCauses(cause, new Map());
}

function isResponseCause(value: unknown): boolean {
  return value instanceof DownstreamHttpError || value instanceof ValidationError;
}

/** The cause plus own data properties, flattening arrays such as `AggregateError.errors`. */
function nestedValues(error: Error): unknown[] {
  const values = Reflect.ownKeys(error).flatMap((key) => {
    const descriptor = Reflect.getOwnPropertyDescriptor(error, key);
    if (key === "cause" || isNil(descriptor) || !("value" in descriptor)) {
      return [];
    }
    const value: unknown = descriptor.value;
    return Array.isArray(value) ? (value as unknown[]) : [value];
  });
  return [error.cause, ...values];
}

function containsResponseCause(value: unknown, seen: Set<Error>): boolean {
  if (isResponseCause(value)) {
    return true;
  }
  if (!(value instanceof Error) || seen.has(value)) {
    return false;
  }
  seen.add(value);
  return nestedValues(value).some((nested) => containsResponseCause(nested, seen));
}

/** Shares one rebuilt copy per error; a cycle back to an error still being rebuilt is omitted. */
function rebuildWithoutResponseCauses(value: unknown, rebuilt: Map<Error, unknown>): unknown {
  if (isResponseCause(value)) {
    return undefined;
  }
  if (!(value instanceof Error) || !containsResponseCause(value, new Set())) {
    return value;
  }
  if (rebuilt.has(value)) {
    return rebuilt.get(value);
  }
  rebuilt.set(value, undefined);
  const rebuild = (nested: unknown): unknown => rebuildWithoutResponseCauses(nested, rebuilt);
  const descriptors: PropertyDescriptorMap = {};
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Reflect.getOwnPropertyDescriptor(value, key);
    if (key === "cause" || isNil(descriptor)) {
      continue;
    }
    const nested: unknown = descriptor.value;
    descriptors[key] =
      "value" in descriptor
        ? { ...descriptor, value: Array.isArray(nested) ? nested.map(rebuild) : rebuild(nested) }
        : descriptor;
  }
  descriptors["cause"] = { value: rebuild(value.cause), configurable: true, writable: true };
  const sanitized: unknown = Object.create(Reflect.getPrototypeOf(value), descriptors);
  rebuilt.set(value, sanitized);
  return sanitized;
}

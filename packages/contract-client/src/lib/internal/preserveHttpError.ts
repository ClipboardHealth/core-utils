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
 * Removes internal response data while retaining caller-owned error context. The walk follows
 * errors, arrays and plain objects; other class instances, such as `Date` or `Map`, are kept as is.
 * Values with nothing to remove keep their identity; a rebuilt error keeps its prototype and own
 * properties, and a rebuilt cycle stays a cycle. A throwing getter or proxy trap throws here, and
 * callers fall back to omitting the cause.
 */
export function sanitizeResponseCause(cause: unknown): unknown {
  return rebuildWithoutResponseCauses(cause, new Map());
}

function isResponseCause(value: unknown): boolean {
  return value instanceof DownstreamHttpError || value instanceof ValidationError;
}

function isTraversable(value: unknown): value is object {
  if (value instanceof Error || Array.isArray(value)) {
    return true;
  }
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const prototype: unknown = Reflect.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** Own property descriptors to walk; an array's `length` and an error's `cause` are excluded. */
function walkedDescriptors(value: object): [PropertyKey, PropertyDescriptor][] {
  const descriptors: PropertyDescriptorMap = Object.getOwnPropertyDescriptors(value);
  return (
    Reflect.ownKeys(descriptors)
      .filter(
        (key) =>
          !(Array.isArray(value) && key === "length") &&
          !(value instanceof Error && key === "cause"),
      )
      // Every key comes from the descriptor map itself, so each lookup is defined.
      .map((key) => [key, descriptors[key]!])
  );
}

function nestedValues(value: object): unknown[] {
  const values = walkedDescriptors(value).map(([, descriptor]): unknown => descriptor.value);
  return value instanceof Error ? [value.cause, ...values] : values;
}

function containsResponseCause(value: unknown, seen: WeakSet<object>): boolean {
  if (isResponseCause(value)) {
    return true;
  }
  if (!isTraversable(value) || seen.has(value)) {
    return false;
  }
  seen.add(value);
  return nestedValues(value).some((nested) => containsResponseCause(nested, seen));
}

/** Rebuilds only containers that reach a response cause, sharing one copy per original. */
function rebuildWithoutResponseCauses(value: unknown, rebuilt: Map<object, unknown>): unknown {
  if (isResponseCause(value)) {
    return undefined;
  }
  if (!isTraversable(value)) {
    return value;
  }
  if (rebuilt.has(value)) {
    return rebuilt.get(value);
  }
  if (!containsResponseCause(value, new WeakSet())) {
    return value;
  }
  const sanitized: object = Array.isArray(value)
    ? []
    : (Object.create(Reflect.getPrototypeOf(value)) as object);
  // Registered before its contents so a cycle back to this value points at the copy.
  rebuilt.set(value, sanitized);
  for (const [key, descriptor] of walkedDescriptors(value)) {
    Object.defineProperty(
      sanitized,
      key,
      "value" in descriptor
        ? { ...descriptor, value: rebuildWithoutResponseCauses(descriptor.value, rebuilt) }
        : descriptor,
    );
  }
  if (value instanceof Error) {
    Object.defineProperty(sanitized, "cause", {
      value: rebuildWithoutResponseCauses(value.cause, rebuilt),
      configurable: true,
      writable: true,
    });
  }
  return sanitized;
}

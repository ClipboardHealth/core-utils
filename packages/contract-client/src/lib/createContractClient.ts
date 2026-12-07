import { failure, isNil, type ServiceResult, success } from "@clipboard-health/util-ts";
import { createORPCClient, type Client, type ClientContext } from "@orpc/client";
import { type StandardLinkOptions } from "@orpc/client/standard";
import {
  type AnyContractProcedure,
  type AnyContractRouter,
  type ContractRouterClient,
  type ErrorMap,
  type InferContractRouterErrorMap,
  isContractProcedure,
  ValidationError,
} from "@orpc/contract";
import { RequestValidationPlugin, ResponseValidationPlugin } from "@orpc/contract/plugins";
import { OpenAPILink, type OpenAPILinkOptions } from "@orpc/openapi-client/fetch";

import { type ContractClientError, ContractClientUnexpectedError } from "./contractClientError";
import { mapCallError } from "./internal/mapCallError";
import {
  decodeHttpError,
  preserveHttpError,
  sanitizeResponseCause,
} from "./internal/preserveHttpError";

// oxlint-disable-next-line typescript/no-generated-empty-object-type -- This is oRPC's exact default context, preserving its optional context and options types.
type DefaultContext = Record<never, never>;

export interface ContractClientOptions<TContext extends ClientContext = DefaultContext> {
  url: OpenAPILinkOptions<TContext>["url"];
  headers?: OpenAPILinkOptions<TContext>["headers"];
  logger: {
    error(message: string, metadata: Record<string, unknown>): void;
    warn(message: string, metadata: Record<string, unknown>): void;
  };
  metrics?: { increment(name: string, value: number, tags?: Record<string, string>): void };
  validateRequest?: boolean;
  link?: Pick<OpenAPILinkOptions<TContext>, "adapterInterceptors" | "interceptors" | "plugins">;
}

type ResultClient<TClient, TErrorMap extends ErrorMap> = TClient extends (
  ...arguments_: infer TArguments
) => PromiseLike<infer TOutput>
  ? (...arguments_: TArguments) => Promise<ServiceResult<TOutput, ContractClientError<TErrorMap>>>
  : never;

export type ContractClient<
  TRouter extends AnyContractRouter,
  TContext extends ClientContext = DefaultContext,
> = TRouter extends AnyContractProcedure
  ? ResultClient<ContractRouterClient<TRouter, TContext>, InferContractRouterErrorMap<TRouter>>
  : {
      [K in keyof TRouter]: TRouter[K] extends AnyContractRouter
        ? ContractClient<TRouter[K], TContext>
        : never;
    };

export function createContractClient<
  TRouter extends AnyContractRouter,
  TContext extends ClientContext = DefaultContext,
>(contract: TRouter, options: ContractClientOptions<TContext>): ContractClient<TRouter, TContext> {
  const link = new OpenAPILink(contract, {
    url: options.url,
    ...(isNil(options.headers) ? {} : { headers: options.headers }),
    ...options.link,
    plugins: [
      ...(options.validateRequest === false
        ? []
        : [new RequestValidationPlugin<TContext>(contract)]),
      new ContractResponseValidationPlugin<TContext>(contract),
      ...(options.link?.plugins ?? []),
    ],
    ...(isNil(options.link?.interceptors) ? {} : { interceptors: [...options.link.interceptors] }),
    adapterInterceptors: [...(options.link?.adapterInterceptors ?? [])],
    clientInterceptors: [preserveHttpError],
    customErrorResponseBodyDecoder: decodeHttpError,
  });

  function wrap(router: AnyContractRouter, path: string[]): unknown {
    if (isContractProcedure(router)) {
      const client = createORPCClient<Client<TContext, unknown, unknown, never>>(link, { path });
      return async (...arguments_: Parameters<typeof client>) => {
        try {
          const output = await client(...arguments_);
          return success(output);
        } catch (cause) {
          try {
            return failure(
              await mapCallError({
                cause,
                errorMap: router["~orpc"].errorMap,
                options,
                procedure: path.join("."),
                route: router["~orpc"].route,
                inputSchema: router["~orpc"].inputSchema,
                outputSchema: router["~orpc"].outputSchema,
              }),
            );
          } catch {
            return failure(
              new ContractClientUnexpectedError({
                procedure: path.join("."),
                cause: sanitizeOrOmitCause(cause),
              }),
            );
          }
        }
      };
    }

    if (typeof router !== "object" || isNil(router)) {
      throw new TypeError("Expected a contract router");
    }
    return Object.fromEntries(
      Object.entries(router).map(([key, value]) => [key, wrap(value, [...path, key])]),
    );
  }

  // The contract walk preserves every key and the oRPC procedure's arguments; only its result changes.
  return wrap(contract, []) as ContractClient<TRouter, TContext>;
}

/** Reports an output schema that throws, instead of returning issues, as a validation failure. */
class ContractResponseValidationPlugin<
  TContext extends ClientContext,
> extends ResponseValidationPlugin<TContext> {
  public override init(options: StandardLinkOptions<TContext>): void {
    const validators: NonNullable<StandardLinkOptions<TContext>["interceptors"]> = [];
    super.init({ ...options, interceptors: validators });
    options.interceptors = [
      ...(options.interceptors ?? []),
      ...validators.map((validate) => wrapOutputValidator(validate)),
    ];
  }
}

function wrapOutputValidator<TContext extends ClientContext>(
  validate: NonNullable<StandardLinkOptions<TContext>["interceptors"]>[number],
): NonNullable<StandardLinkOptions<TContext>["interceptors"]>[number] {
  return async (interceptorOptions) => {
    let received = false;
    try {
      return await validate({
        ...interceptorOptions,
        next: async (...arguments_) => {
          const output = await interceptorOptions.next(...arguments_);
          received = true;
          return output;
        },
      });
    } catch (error) {
      // Once output is received, only the output schema runs; its exception may hold the value.
      if (received && !(error instanceof ValidationError)) {
        throw new ValidationError({
          message: "Output schema threw",
          issues: [OUTPUT_SCHEMA_THREW],
          data: undefined,
        });
      }
      throw error;
    }
  };
}

const OUTPUT_SCHEMA_THREW = {
  message: "Output schema threw",
  path: [],
  code: "schema_validation_threw",
};

/** Omits the cause when inspecting it throws, so the fallback can't reject the call. */
function sanitizeOrOmitCause(cause: unknown): unknown {
  try {
    return sanitizeResponseCause(cause);
  } catch {
    return undefined;
  }
}

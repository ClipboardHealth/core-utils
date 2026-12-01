import { type apiErrors } from "@clipboard-health/contract-core";
import { failure, type ServiceResult, success } from "@clipboard-health/util-ts";
import { createORPCClient, type Client, type ClientContext } from "@orpc/client";
import {
  type AnyContractProcedure,
  type AnyContractRouter,
  type AnySchema,
  type ContractRouterClient,
  type ErrorMap,
  type InferContractRouterErrorMap,
  type InferSchemaOutput,
  isContractProcedure,
} from "@orpc/contract";
import { RequestValidationPlugin, ResponseValidationPlugin } from "@orpc/contract/plugins";
import { OpenAPILink, type OpenAPILinkOptions } from "@orpc/openapi-client/fetch";

import { type ContractClientError, ContractClientUnexpectedError } from "./contractClientError";
import { mapCallError } from "./internal/mapCallError";
import { decodeHttpError, preserveHttpError } from "./internal/preserveHttpError";

// oxlint-disable-next-line typescript/no-generated-empty-object-type -- This is oRPC's exact default context, preserving its optional context and options types.
type DefaultContext = Record<never, never>;

export interface ContractClientOptions<TContext extends ClientContext = DefaultContext> {
  url: OpenAPILinkOptions<TContext>["url"];
  headers?: OpenAPILinkOptions<TContext>["headers"];
  logger: { error(message: string, metadata: Record<string, unknown>): void };
  metrics?: { increment(name: string, value: number, tags?: Record<string, string>): void };
  validateRequest?: boolean;
  link?: Pick<OpenAPILinkOptions<TContext>, "adapterInterceptors" | "interceptors" | "plugins">;
}

type ApiErrors = InferSchemaOutput<typeof apiErrors>;

// oRPC infers ORPCError unions; this selects only declarations with a data schema.
type InferDeclaredErrorData<TErrorMap extends ErrorMap> = {
  [K in keyof TErrorMap]: TErrorMap[K] extends { data: infer TSchema extends AnySchema }
    ? InferSchemaOutput<TSchema>
    : never;
}[keyof TErrorMap];

type ResultClient<TClient, TErrorMap extends ErrorMap> = TClient extends (
  ...arguments_: infer TArguments
) => PromiseLike<infer TOutput>
  ? (
      ...arguments_: TArguments
    ) => Promise<
      ServiceResult<
        TOutput,
        ContractClientError<InferDeclaredErrorData<TErrorMap> | ApiErrors | undefined>
      >
    >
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
  const client = createORPCClient<Client<TContext, unknown, unknown, never>>(
    new OpenAPILink(contract, {
      url: options.url,
      ...(options.headers === undefined ? {} : { headers: options.headers }),
      ...options.link,
      plugins: [
        ...(options.validateRequest === false
          ? []
          : [new RequestValidationPlugin<TContext>(contract)]),
        new ResponseValidationPlugin<TContext>(contract),
        ...(options.link?.plugins ?? []),
      ],
      ...(options.link?.interceptors === undefined
        ? {}
        : { interceptors: [...options.link.interceptors] }),
      clientInterceptors: [preserveHttpError],
      customErrorResponseBodyDecoder: decodeHttpError,
    }),
  );

  function wrap(router: AnyContractRouter, underlying: typeof client, path: string[]): unknown {
    if (isContractProcedure(router)) {
      return async (...arguments_: Parameters<typeof client>) => {
        try {
          const output = await underlying(...arguments_);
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
            // Calls never reject: an error while mapping the failure keeps the original cause.
            return failure(new ContractClientUnexpectedError({ procedure: path.join("."), cause }));
          }
        }
      };
    }

    if (typeof router !== "object" || router === null) {
      throw new TypeError("Expected a contract router");
    }
    return Object.fromEntries(
      Object.entries(router).map(([key, value]) => [
        key,
        // oRPC exposes another callable client at every string key; the contract selects valid keys.
        wrap(value, Reflect.get(underlying, key) as typeof client, [...path, key]),
      ]),
    );
  }

  // The contract walk preserves every key and the oRPC procedure's arguments; only its result changes.
  return wrap(contract, client, []) as ContractClient<TRouter, TContext>;
}

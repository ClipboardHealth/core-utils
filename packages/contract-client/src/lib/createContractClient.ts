import { failure, type ServiceResult, success } from "@clipboard-health/util-ts";
import { createORPCClient, type Client, type ClientContext } from "@orpc/client";
import {
  type AnyContractRouter,
  type ContractRouterClient,
  isContractProcedure,
} from "@orpc/contract";
import { RequestValidationPlugin, ResponseValidationPlugin } from "@orpc/contract/plugins";
import { OpenAPILink, type OpenAPILinkOptions } from "@orpc/openapi-client/fetch";

import { type ContractClientError } from "./contractClientError";
import { mapCallError } from "./internal/mapCallError";
import {
  CALL_RESPONSE,
  type CallResponseRecord,
  preserveHttpError,
} from "./internal/preserveHttpError";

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

type ResultClient<TClient> = TClient extends (
  ...arguments_: infer TArguments
) => PromiseLike<infer TOutput>
  ? (...arguments_: TArguments) => Promise<ServiceResult<TOutput, ContractClientError>>
  : { [K in keyof TClient]: ResultClient<TClient[K]> };

export type ContractClient<
  TRouter extends AnyContractRouter,
  TContext extends ClientContext = DefaultContext,
> = ResultClient<ContractRouterClient<TRouter, TContext>>;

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
    }),
  );

  function wrap(router: AnyContractRouter, underlying: typeof client, path: string[]): unknown {
    if (isContractProcedure(router)) {
      return async (...arguments_: Parameters<typeof client>) => {
        const responseRecord: CallResponseRecord = {};
        const [, callOptions] = arguments_;
        try {
          const callArguments: Parameters<typeof client> = [...arguments_];
          callArguments[1] = {
            ...callOptions,
            context: Object.assign({}, callOptions?.context, { [CALL_RESPONSE]: responseRecord }),
          };
          const output = await underlying(...callArguments);
          return success(output);
        } catch (cause) {
          return failure(
            mapCallError({
              cause,
              responseRecord,
              options,
              procedure: path.join("."),
              route: router["~orpc"].route,
              inputSchema: router["~orpc"].inputSchema,
              outputSchema: router["~orpc"].outputSchema,
            }),
          );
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

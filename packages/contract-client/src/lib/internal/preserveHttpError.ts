import { type ClientContext } from "@orpc/client";
import { type StandardLinkClientInterceptorOptions } from "@orpc/client/standard";
import {
  StandardBracketNotationSerializer,
  StandardOpenAPIJsonSerializer,
  StandardOpenAPISerializer,
} from "@orpc/openapi-client/standard";
import { type OpenAPILinkOptions } from "@orpc/openapi-client/fetch";

type ClientInterceptor<TContext extends ClientContext> = NonNullable<
  OpenAPILinkOptions<TContext>["clientInterceptors"]
>[number];
type LazyResponse = Awaited<ReturnType<ClientInterceptor<ClientContext>>>;

export const CALL_RESPONSE = Symbol("contract-client response");

export interface CallResponseRecord {
  response?: Pick<LazyResponse, "status" | "headers"> & { body: unknown };
}

const SERIALIZER = new StandardOpenAPISerializer(
  new StandardOpenAPIJsonSerializer(),
  new StandardBracketNotationSerializer({ maxBracketNotationArrayIndex: 4_294_967_294 }),
);

/** Records transport facts without consuming a body before the codec requests it. */
export async function preserveHttpError<TContext extends ClientContext>(
  options: StandardLinkClientInterceptorOptions<TContext> & {
    next: () => Promise<LazyResponse>;
  },
): Promise<LazyResponse> {
  const response = await options.next();
  // The procedure wrapper attaches this private record to each call's copied context.
  const record = options.context[CALL_RESPONSE] as CallResponseRecord;
  const recorded: NonNullable<CallResponseRecord["response"]> = {
    status: response.status,
    headers: response.headers,
    body: undefined,
  };
  record.response = recorded;
  if (response.status >= 200 && response.status < 300) {
    return response;
  }
  if (response.status >= 300 && response.status < 400) {
    throw new Error("Unexpected HTTP redirect response");
  }
  const { body } = response;
  response.body = async () => {
    const decoded = await body();
    recorded.body = SERIALIZER.deserialize(decoded);
    return decoded;
  };
  return response;
}

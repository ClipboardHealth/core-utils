import { type ClientContext } from "@orpc/client";
import { type LinkFetchInterceptorOptions } from "@orpc/client/fetch";
import { toStandardHeaders } from "@orpc/client/standard";

export class ResponseDecodeError extends Error {
  public readonly status: number;
  public readonly headers: unknown;
  public readonly body: string | undefined;

  public constructor(parameters: { response: Response; body: string | undefined; cause: unknown }) {
    const { response, body, cause } = parameters;
    super("Cannot decode HTTP error response body", { cause });
    this.status = response.status;
    this.headers = toStandardHeaders(response.headers);
    this.body = body;
  }
}

export async function preserveHttpError<TContext extends ClientContext>(
  options: LinkFetchInterceptorOptions<TContext> & { next: () => Promise<Response> },
): Promise<Response> {
  const response = await options.next();
  if (response.ok || response.headers.get("content-type")?.startsWith("text/event-stream")) {
    return response;
  }
  let body: string | undefined;
  try {
    body = await response.clone().text();
    await validateErrorBody(response, body);
  } catch (cause) {
    throw new ResponseDecodeError({ response, body, cause });
  }
  return response;
}

async function validateErrorBody(response: Response, body: string): Promise<void> {
  if (response.headers.has("content-disposition")) {
    return;
  }
  const contentType = response.headers.get("content-type");
  if (!contentType || contentType.startsWith("application/json")) {
    // oRPC's fetch decoder accepts an empty JSON body as undefined.
    if (body) {
      JSON.parse(body);
    }
  } else if (contentType.startsWith("multipart/form-data")) {
    await response.clone().formData();
  }
}

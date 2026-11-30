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

type BodyFormat = "json" | "multipart";

/**
 * oRPC decodes a non-2xx body before it builds an `ORPCError`, so an undecodable body would lose
 * the status. Only JSON and multipart decoding can fail; other bodies are left for oRPC to read once.
 */
export async function preserveHttpError<TContext extends ClientContext>(
  options: LinkFetchInterceptorOptions<TContext> & { next: () => Promise<Response> },
): Promise<Response> {
  const response = await options.next();
  const format = response.ok ? undefined : decodedFormat(response);
  if (format === "json") {
    await checkJsonBody(response);
  } else if (format === "multipart") {
    await checkMultipartBody(response);
  }
  return response;
}

function decodedFormat(response: Response): BodyFormat | undefined {
  if (response.headers.has("content-disposition")) {
    return undefined;
  }
  const contentType = response.headers.get("content-type");
  if (!contentType || contentType.startsWith("application/json")) {
    return "json";
  }
  return contentType.startsWith("multipart/form-data") ? "multipart" : undefined;
}

async function checkJsonBody(response: Response): Promise<void> {
  let body: string | undefined;
  try {
    body = await response.clone().text();
    // oRPC's fetch decoder accepts an empty JSON body as undefined.
    if (body) {
      JSON.parse(body);
    }
  } catch (cause) {
    throw new ResponseDecodeError({ response, body, cause });
  }
}

async function checkMultipartBody(response: Response): Promise<void> {
  const raw = response.clone();
  try {
    await response.clone().formData();
  } catch (cause) {
    throw new ResponseDecodeError({ response, body: await readText(raw), cause });
  }
}

async function readText(response: Response): Promise<string | undefined> {
  try {
    return await response.text();
  } catch {
    return undefined;
  }
}

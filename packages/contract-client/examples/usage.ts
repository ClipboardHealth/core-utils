// embedex: packages/contract-client/README.md
import { createContractClient } from "@clipboard-health/contract-client";
import { isFailure, matchServiceResult } from "@clipboard-health/util-ts";
import { oc } from "@orpc/contract";
import { z } from "zod/v3";

const workerProfilesContract = {
  getWorkerProfiles: oc
    .errors({ NOT_FOUND: {} })
    .route({ method: "GET", path: "/s2s/workers", inputStructure: "detailed" })
    .input(z.object({ query: z.object({ workerIds: z.array(z.string()) }) }))
    .output(z.array(z.object({ id: z.string(), createdAt: z.coerce.date() }))),
};

export async function loadWorkerProfiles(parameters: {
  url: string;
  getToken: () => Promise<string>;
  logger: {
    error(message: string, metadata: Record<string, unknown>): void;
    warn(message: string, metadata: Record<string, unknown>): void;
  };
  metrics: { increment(name: string, value: number, tags?: Record<string, string>): void };
}): Promise<string> {
  const { url, getToken, logger, metrics } = parameters;
  const client = createContractClient(workerProfilesContract, {
    url,
    headers: async () => ({ authorization: await getToken() }),
    logger,
    metrics,
  });
  const result = await client.getWorkerProfiles(
    { query: { workerIds: ["worker-123"] } },
    { signal: AbortSignal.timeout(3000) },
  );

  if (isFailure(result) && result.error._tag === "http" && result.error.downstreamStatus === 404) {
    return "No worker profiles found";
  }

  return matchServiceResult(result, {
    onSuccess: (profiles) => `Loaded ${profiles.length} worker profiles`,
    onError: {
      http: (error) => `Backend responded with ${error.downstreamStatus}`,
      undeclaredStatus: (error) =>
        `Backend responded with undeclared status ${error.downstreamStatus}`,
      requestValidation: () => "The request does not match the contract",
      responseValidation: () => "The response does not match the contract",
      transport: (error) => `Backend call failed due to ${error.reason}`,
      unexpected: () => "Backend call failed unexpectedly",
    },
  });
}

import { z } from "zod/v4";

export const response = z.object({ links: z.object({ next: z.string().optional() }) });

import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { versionReport } from "../version.ts";

export async function registerVersionRoutes(app: FastifyInstance): Promise<void> {
  const query = z.object({ refresh: z.enum(["0", "1"]).optional() });

  /** Installed versions per component plus the latest known release. */
  app.get("/api/version", async (req) => {
    const q = query.parse(req.query ?? {});
    return { data: await versionReport({ refresh: q.refresh === "1" }) };
  });
}

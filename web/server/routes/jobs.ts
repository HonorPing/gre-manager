import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { jobs } from "../jobs/manager.ts";
import { errors } from "../errors.ts";
import { audit } from "../audit.ts";

const idParam = z.object({ id: z.string().uuid() });

export async function registerJobRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/jobs", async (req) => {
    const q = z.object({ limit: z.coerce.number().int().min(1).max(200).default(50) }).parse(req.query);
    const list = await jobs.list(q.limit);
    return { data: list, stats: await jobs.stats() };
  });

  app.get("/api/jobs/:id", async (req) => {
    const { id } = idParam.parse(req.params);
    const job = await jobs.get(id);
    if (!job) throw errors.notFound("job");
    return { data: { ...job, log: await jobs.readLog(id, 0, 500) } };
  });

  app.get("/api/jobs/:id/log", async (req) => {
    const { id } = idParam.parse(req.params);
    const q = z.object({ from: z.coerce.number().int().min(0).default(0) }).parse(req.query);
    const job = await jobs.get(id);
    if (!job) throw errors.notFound("job");
    return { data: { status: job.status, exit_code: job.exit_code, error: job.error, lines: await jobs.readLog(id, q.from) } };
  });

  app.post("/api/jobs/:id/cancel", async (req) => {
    const { id } = idParam.parse(req.params);
    const job = await jobs.cancel(id, req.session!.username);
    if (!job) throw errors.notFound("job");
    await audit({
      actor: req.session!.username,
      ip: req.ip,
      method: req.method,
      path: req.raw.url ?? "",
      action: "job.cancel",
      target: id,
      result: "ok",
      status: 200,
      request_id: req.id,
    });
    return { data: job };
  });

  /**
   * Live job output. SSE rather than polling so a 3-minute `map add` shows
   * each step as the CLI prints it.
   */
  app.get("/api/jobs/:id/events", async (req, reply) => {
    const { id } = idParam.parse(req.params);
    const job = await jobs.get(id);
    if (!job) throw errors.notFound("job");

    reply.raw.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    reply.hijack();

    let seq = 0;
    const write = (event: string, data: unknown, id?: number) => {
      let chunk = "";
      if (id !== undefined) chunk += `id: ${id}\n`;
      chunk += `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
      reply.raw.write(chunk);
      seq = id ?? seq;
    };

    write("status", { status: job.status, exit_code: job.exit_code, error: job.error, summary: job.summary });

    const existing = await jobs.readLog(id, 0);
    for (const [i, line] of existing.entries()) write("line", { line }, i + 1);

    const unsubscribe = jobs.subscribe(id, (e) => {
      if (e.type === "line") {
        const { line } = e.data as { line: string };
        write("line", { line }, ++seq);
      } else {
        const data = e.data as { status: string; exit_code: number | null; error: string | null };
        write("status", data);
      }
    });

    const heartbeat = setInterval(() => reply.raw.write(": ping\n\n"), 15_000);
    const done = () => {
      clearInterval(heartbeat);
      unsubscribe();
      reply.raw.end();
    };
    req.raw.on("close", done);
    req.raw.on("error", done);

    // A finished job has nothing more to stream: close after the backlog.
    const current = await jobs.get(id);
    if (current && current.status !== "running" && current.status !== "queued") setImmediate(done);
  });
}

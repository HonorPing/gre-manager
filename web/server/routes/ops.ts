import type { FastifyInstance } from "fastify";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { config, paths } from "../config.ts";
import { errors } from "../errors.ts";
import { effectiveConfig, listBackups, safeBackupPath, store, tailLog } from "../core/store.ts";
import { actions } from "../core/actions.ts";
import { enqueue } from "./helpers.ts";
import { settingsPatchSchema, logsQuery } from "../schemas.ts";
import { patchSettings } from "../lib/configStore.ts";
import { readAudit } from "../audit.ts";
import { cliVersion } from "./inventory.ts";
import { jobs } from "../jobs/manager.ts";

const nameParam = z.object({ name: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/) });

export async function registerOpsRoutes(app: FastifyInstance): Promise<void> {
  /* ---------- Settings ---------- */
  app.get("/api/settings", async () => {
    return {
      data: {
        values: await effectiveConfig(),
        raw: (await store.getConfig()) ?? {},
        paths: { etc: paths.etc, config: paths.config, allocations: paths.allocations, log: paths.logFile },
      },
    };
  });

  app.patch("/api/settings", async (req) => {
    const body = settingsPatchSchema.parse(req.body);
    await patchSettings(body as Record<string, unknown>);
    return { data: { values: await effectiveConfig(), saved: Object.keys(body) } };
  });

  /* ---------- Logs ---------- */
  app.get("/api/logs", async (req) => {
    const q = logsQuery.parse(req.query);
    if (q.source === "audit") {
      return { data: { source: "audit", kind: "json", entries: await readAudit(q.limit) } };
    }
    const lines = await tailLog(q.limit);
    return { data: { source: "cli", kind: "text", file: paths.logFile, lines } };
  });

  /* ---------- Backups ---------- */
  app.get("/api/backups", async () => {
    return { data: { items: await listBackups(), dir: paths.backups } };
  });

  app.post("/api/backups", async (req, reply) => {
    const { job } = await enqueue(req, actions.backupCreate());
    reply.code(202);
    return { data: { job } };
  });

  app.post("/api/backups/restore", async (req, reply) => {
    const body = z.object({ name: z.string().min(1).max(200) }).strict().parse(req.body);
    const file = safeBackupPath(body.name);
    if (!file) throw errors.notFound(`پشتیبان ${body.name}`);
    const { job } = await enqueue(req, actions.backupRestore(file), body.name);
    reply.code(202);
    return { data: { job } };
  });

  app.get("/api/backups/:name/download", async (req, reply) => {
    const { name } = nameParam.parse(req.params);
    const file = safeBackupPath(name);
    if (!file || !fs.statSync(file).isFile()) throw errors.notFound(`پشتیبان ${name}`);
    reply.header("Content-Type", "application/gzip");
    reply.header("Content-Disposition", `attachment; filename="${path.basename(file)}"`);
    return reply.send(fs.createReadStream(file));
  });

  /* ---------- Diagnostics ---------- */
  app.post("/api/diagnostics/tunnel/:name", async (req, reply) => {
    const { name } = nameParam.parse(req.params);
    if (!(await store.getTunnel(name))) throw errors.notFound(`تونل ${name}`);
    const { job } = await enqueue(req, actions.diagTunnel(name), name);
    reply.code(202);
    return { data: { job } };
  });

  app.post("/api/diagnostics/tunnels", async (req, reply) => {
    const { job } = await enqueue(req, actions.diagAllTunnels());
    reply.code(202);
    return { data: { job } };
  });

  app.post("/api/diagnostics/panel/:name", async (req, reply) => {
    const { name } = nameParam.parse(req.params);
    if (!(await store.getPanel(name))) throw errors.notFound(`پنل ${name}`);
    const { job } = await enqueue(req, actions.diagPanel(name), name);
    reply.code(202);
    return { data: { job } };
  });

  app.post("/api/diagnostics/system", async (req, reply) => {
    const { job } = await enqueue(req, actions.diagSystem());
    reply.code(202);
    return { data: { job } };
  });

  /* ---------- Web service itself ---------- */
  app.get("/api/web/status", async () => {
    const status = {
      version: config.version,
      cli_version: cliVersion(),
      listen: `${config.host}:${config.port}`,
      public_url: config.publicUrl || null,
      loopback_only: ["127.0.0.1", "::1", "localhost"].includes(config.host),
      uptime_s: Math.round(process.uptime()),
      pid: process.pid,
      node: process.version,
      host: os.hostname(),
      jobs: await jobs.stats(),
      paths: { etc: paths.etc, web: paths.web, audit: paths.webAudit },
    };
    return { data: status };
  });

  /**
   * Update is the CLI's own update.sh, run as a job so its output is visible.
   * It needs root and network access to the source repository.
   */
  app.post("/api/web/update", async (req, reply) => {
    const { job } = await enqueue(req, {
      id: "web.update",
      args: ["web", "update"],
      summary: "به‌روزرسانی GRE Tunnel Manager",
    });
    reply.code(202);
    return { data: { job } };
  });
}

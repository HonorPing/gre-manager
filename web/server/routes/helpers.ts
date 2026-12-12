import type { FastifyRequest } from "fastify";
import { ApiError } from "../errors.ts";
import { audit } from "../audit.ts";
import { jobs, type JobRecord } from "../jobs/manager.ts";
import type { CliAction } from "../core/actions.ts";

export interface EnqueuedJob {
  job: JobRecord;
  replayed: boolean;
}

/** Returns the job an Idempotency-Key already created, so retries never re-run the CLI. */
export async function replayJob(req: FastifyRequest): Promise<JobRecord | null> {
  const key = header(req, "idempotency-key");
  if (!key) return null;
  return jobs.findByKey(key);
}

/**
 * Creates the job behind a mutating request. The `Idempotency-Key` header is
 * honoured for 24h so a double tap or a retried POST never runs a second
 * `gre-manager add`.
 */
export async function enqueue(
  req: FastifyRequest,
  action: CliAction,
  target?: string,
): Promise<EnqueuedJob> {
  const key = header(req, "idempotency-key");
  if (key) {
    const existing = await jobs.findByKey(key);
    if (existing) return { job: existing, replayed: true };
  }
  const job = await jobs.create(action, {
    actor: req.session?.username ?? "anonymous",
    idempotencyKey: key,
    label: action.id,
  });
  await audit({
    actor: req.session?.username ?? "anonymous",
    ip: req.ip,
    method: req.method,
    path: req.raw.url ?? "",
    action: action.id,
    ...(target ? { target } : {}),
    result: "ok",
    status: 202,
    request_id: req.id,
  });
  return { job, replayed: false };
}

export function header(req: FastifyRequest, name: string): string | undefined {
  const v = req.headers[name];
  if (Array.isArray(v)) return v[0];
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}

export function requireBody<T>(value: T | undefined): T {
  if (value === undefined || value === null) throw new ApiError("validation_failed", "بدنه درخواست لازم است.");
  return value;
}

export async function lookup<T>(value: T | null | undefined, what: string): Promise<T> {
  if (!value) throw new ApiError("not_found", `${what} یافت نشد.`);
  return value;
}

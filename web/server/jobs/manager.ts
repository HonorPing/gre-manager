import fsp from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import { config, paths } from "../config.ts";
import { atomicWriteJson, readJsonFile } from "../lib/fsx.ts";
import { runCli, cliErrorLine } from "../core/cli.ts";

export type JobStatus = "queued" | "running" | "succeeded" | "failed" | "cancelled";

export interface JobRecord {
  id: string;
  action: string;
  summary: string;
  /** argv as sent to the CLI; stdin answers are never stored (they may hold secrets) */
  args: string[];
  status: JobStatus;
  exit_code: number | null;
  error: string | null;
  created_at: number;
  started_at: number | null;
  finished_at: number | null;
  actor: string;
  label?: string;
  /** Structured payload for the UI after completion */
  result?: Record<string, unknown>;
}

interface JobIndex {
  version: number;
  jobs: JobRecord[];
  idempotency: Record<string, { job_id: string; created_at: number }>;
}

const IDEM_TTL = 24 * 3600 * 1000;
const MAX_LOG_BYTES = 512 * 1024;

export interface JobEvent {
  type: "status" | "line";
  data: unknown;
}

export class JobManager {
  private index: JobIndex = { version: 1, jobs: [], idempotency: {} };
  private loaded = false;
  private queue: string[] = [];
  private running: string | null = null;
  private controllers = new Map<string, AbortController>();
  private emitters = new Map<string, EventEmitter>();
  private pending = new Map<string, () => Promise<JobRecord>>();
  private serial: Promise<unknown> = Promise.resolve();
  readonly concurrency = 1;

  get indexPath(): string {
    return path.join(paths.webJobs, "index.json");
  }

  logPath(id: string): string {
    return path.join(paths.webJobs, `${id}.log`);
  }

  private async ensureLoaded(): Promise<void> {
    if (this.loaded) return;
    const idx = await readJsonFile<JobIndex>(this.indexPath);
    if (idx && Array.isArray(idx.jobs)) {
      // A job that was running when the service died is not "running" any more.
      for (const j of idx.jobs) {
        if (j.status === "running" || j.status === "queued") {
          j.status = "failed";
          j.error = j.error ?? "سرویس در میانه اجرا متوقف شد.";
          j.finished_at = j.finished_at ?? Date.now();
        }
      }
      this.index = { version: 1, jobs: idx.jobs, idempotency: idx.idempotency ?? {} };
    } else {
      this.index = { version: 1, jobs: [], idempotency: {} };
    }
    this.loaded = true;
    await fsp.mkdir(paths.webJobs, { recursive: true, mode: 0o700 });
    await this.prune();
  }

  private async persist(): Promise<void> {
    this.serial = this.serial.then(
      () => atomicWriteJson(this.indexPath, this.index, 0o600),
      () => atomicWriteJson(this.indexPath, this.index, 0o600),
    );
    await this.serial;
  }

  private emitter(id: string): EventEmitter {
    let e = this.emitters.get(id);
    if (!e) {
      e = new EventEmitter();
      e.setMaxListeners(50);
      this.emitters.set(id, e);
    }
    return e;
  }

  private notify(job: JobRecord): void {
    this.emitter(job.id).emit("event", { type: "status", data: publicJob(job) } satisfies JobEvent);
  }

  async list(limit = 50): Promise<JobRecord[]> {
    await this.ensureLoaded();
    return [...this.index.jobs].sort((a, b) => b.created_at - a.created_at).slice(0, limit);
  }

  async get(id: string): Promise<JobRecord | null> {
    await this.ensureLoaded();
    return this.index.jobs.find((j) => j.id === id) ?? null;
  }

  /** Idempotent creation: a repeated key returns the job it created before. */
  async findByKey(key: string | undefined): Promise<JobRecord | null> {
    if (!key) return null;
    await this.ensureLoaded();
    const hit = this.index.idempotency[key];
    if (!hit) return null;
    if (Date.now() - hit.created_at > IDEM_TTL) {
      delete this.index.idempotency[key];
      return null;
    }
    return this.get(hit.job_id);
  }

  async create(
    action: { id: string; args: string[]; summary: string; stdin?: string[] },
    meta: { actor: string; idempotencyKey?: string | undefined; label?: string | undefined },
  ): Promise<JobRecord> {
    await this.ensureLoaded();
    const job: JobRecord = {
      id: crypto.randomUUID(),
      action: action.id,
      summary: action.summary,
      args: action.args,
      status: "queued",
      exit_code: null,
      error: null,
      created_at: Date.now(),
      started_at: null,
      finished_at: null,
      actor: meta.actor,
      ...(meta.label ? { label: meta.label } : {}),
    };
    this.index.jobs.unshift(job);
    if (meta.idempotencyKey) {
      this.index.idempotency[meta.idempotencyKey] = { job_id: job.id, created_at: Date.now() };
    }
    this.pending.set(job.id, () => this.execute(job, action.stdin ?? []));
    this.queue.push(job.id);
    await this.persist();
    this.notify(job);
    void this.pump();
    return job;
  }

  private async pump(): Promise<void> {
    if (this.running) return;
    const nextId = this.queue.shift();
    if (!nextId) return;
    const job = this.index.jobs.find((j) => j.id === nextId);
    const runner = this.pending.get(nextId);
    if (!job || !runner) return;
    this.pending.delete(nextId);
    this.running = nextId;
    try {
      await runner();
    } finally {
      this.running = null;
      void this.pump();
    }
  }

  private async appendLog(id: string, line: string): Promise<void> {
    const file = this.logPath(id);
    await fsp.appendFile(file, line + "\n", { mode: 0o600 }).catch(() => undefined);
    this.emitter(id).emit("event", { type: "line", data: { line } } satisfies JobEvent);
  }

  private async execute(job: JobRecord, stdin: string[]): Promise<JobRecord> {
    const controller = new AbortController();
    this.controllers.set(job.id, controller);
    job.status = "running";
    job.started_at = Date.now();
    await this.persist();
    this.notify(job);
    await this.appendLog(job.id, `$ gre-manager ${job.args.join(" ")}`);
    await this.appendLog(job.id, `# ${job.summary}`);

    let flushTimer: NodeJS.Timeout | null = null;
    let buffer: string[] = [];
    const flush = async () => {
      if (!buffer.length) return;
      const lines = buffer;
      buffer = [];
      for (const l of lines) await this.appendLog(job.id, l);
    };

    try {
      const res = await runCli(job.args, {
        stdin,
        signal: controller.signal,
        onLine: (line) => {
          buffer.push(line);
          if (buffer.length >= 25) {
            void flush();
          } else if (!flushTimer) {
            flushTimer = setTimeout(() => {
              flushTimer = null;
              void flush();
            }, 120);
          }
        },
      });
      if (flushTimer) clearTimeout(flushTimer);
      await flush();

      const cancelled = controller.signal.aborted && res.code !== 0;
      job.exit_code = res.code;
      if (cancelled) {
        job.status = "cancelled";
        job.error = "اجرا توسط کاربر متوقف شد.";
        await this.appendLog(job.id, "# لغو شد.");
      } else if (res.timedOut) {
        job.status = "failed";
        job.error = "زمان اجرای دستور به پایان رسید.";
        await this.appendLog(job.id, "# timeout");
      } else if (res.code === 0) {
        job.status = "succeeded";
        job.result = extractResult(job.action, res.stdout);
      } else {
        job.status = "failed";
        job.error = cliErrorLine(res);
      }
    } catch (e) {
      if (flushTimer) clearTimeout(flushTimer);
      await flush();
      job.status = "failed";
      job.error = (e as Error).message;
      await this.appendLog(job.id, `# ${job.error}`);
    } finally {
      this.controllers.delete(job.id);
      job.finished_at = Date.now();
      await this.persist();
      this.notify(job);
      await this.trimLog(job.id);
    }
    return job;
  }

  private async trimLog(id: string): Promise<void> {
    const file = this.logPath(id);
    const st = await fsp.stat(file).catch(() => null);
    if (!st || st.size < MAX_LOG_BYTES) return;
    const fh = await fsp.open(file, "r");
    try {
      const buf = Buffer.alloc(MAX_LOG_BYTES / 2);
      await fh.read(buf, 0, buf.length, st.size - buf.length);
      await fsp.writeFile(file, "# ... (بخش قدیمی لاگ حذف شد) ...\n" + buf.toString("utf8"));
    } finally {
      await fh.close();
    }
  }

  async cancel(id: string, actor: string): Promise<JobRecord | null> {
    const job = await this.get(id);
    if (!job) return null;
    if (job.status === "queued") {
      job.status = "cancelled";
      job.error = "پیش از اجرا لغو شد.";
      job.finished_at = Date.now();
      this.queue = this.queue.filter((q) => q !== id);
      await this.persist();
      this.notify(job);
      return job;
    }
    if (job.status === "running") {
      this.controllers.get(id)?.abort();
      await this.appendLog(id, `# درخواست لغو توسط ${actor}`);
      return job;
    }
    return job;
  }

  async readLog(id: string, fromLine = 0, maxLines = 2000): Promise<string[]> {
    try {
      const raw = await fsp.readFile(this.logPath(id), "utf8");
      const lines = raw.split("\n");
      if (lines.length && lines[lines.length - 1] === "") lines.pop();
      return lines.slice(fromLine, fromLine + maxLines);
    } catch {
      return [];
    }
  }

  async countLogLines(id: string): Promise<number> {
    try {
      const raw = await fsp.readFile(this.logPath(id), "utf8");
      const lines = raw.split("\n");
      if (lines.length && lines[lines.length - 1] === "") lines.pop();
      return lines.length;
    } catch {
      return 0;
    }
  }

  subscribe(id: string, onEvent: (e: JobEvent) => void): () => void {
    const em = this.emitter(id);
    const handler = (e: JobEvent) => onEvent(e);
    em.on("event", handler);
    return () => em.off("event", handler);
  }

  async waitFor(id: string, timeoutMs = 120_000): Promise<JobRecord | null> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const job = await this.get(id);
      if (!job) return null;
      if (job.status !== "queued" && job.status !== "running") return job;
      if (Date.now() > deadline) return job;
      await new Promise((r) => setTimeout(r, 60));
    }
  }

  async prune(): Promise<void> {
    const now = Date.now();
    const keep: JobRecord[] = [];
    for (const job of this.index.jobs) {
      const age = now - job.created_at;
      if (age > config.jobRetentionMs) {
        await fsp.rm(this.logPath(job.id), { force: true }).catch(() => undefined);
      } else {
        keep.push(job);
      }
    }
    const liveKeys = new Set(keep.map((j) => j.id));
    for (const [k, v] of Object.entries(this.index.idempotency)) {
      if (!liveKeys.has(v.job_id) || now - v.created_at > IDEM_TTL) delete this.index.idempotency[k];
    }
    if (keep.length !== this.index.jobs.length) {
      this.index.jobs = keep;
      await this.persist();
    }
    // Drop orphan log files from failed writes.
    const files = await fsp.readdir(paths.webJobs).catch(() => [] as string[]);
    for (const f of files) {
      if (!f.endsWith(".log")) continue;
      const id = f.slice(0, -4);
      if (!liveKeys.has(id)) await fsp.rm(path.join(paths.webJobs, f), { force: true }).catch(() => undefined);
    }
  }

  async stats(): Promise<{ queued: number; running: number; failed24h: number; succeeded24h: number }> {
    await this.ensureLoaded();
    const dayAgo = Date.now() - 24 * 3600 * 1000;
    return {
      queued: this.queue.length,
      running: this.running ? 1 : 0,
      failed24h: this.index.jobs.filter((j) => j.status === "failed" && j.created_at > dayAgo).length,
      succeeded24h: this.index.jobs.filter((j) => j.status === "succeeded" && j.created_at > dayAgo).length,
    };
  }
}

export function publicJob(job: JobRecord) {
  return job;
}

/** Pulls the payload a handler needs out of the CLI's own output. */
function extractResult(action: string, stdout: string): Record<string, unknown> {
  const clean = stdout.replace(/\x1b\[[0-9;]*m/g, "");
  if (action === "vless.link" || action === "tunnel.remote-script") {
    const m = clean.match(/(vless:\/\/\S+|https?:\/\/\S+)/);
    if (m) return { url: m[1] };
    return { text: clean.trim().slice(0, 8000) };
  }
  const fails = clean.match(/(\d+)\s*خطا/);
  const warns = clean.match(/(\d+)\s*هشدار/);
  return {
    exit: "ok",
    ...(fails ? { fails: Number(fails[1]) } : {}),
    ...(warns ? { warns: Number(warns[1]) } : {}),
    tail: clean.trim().split("\n").slice(-12).join("\n").slice(0, 4000),
  };
}

export const jobs = new JobManager();

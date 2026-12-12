import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";

export const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../..");
export const webRoot = path.join(repoRoot, "web");

export interface Sandbox {
  tmp: string;
  etc: string;
  logDir: string;
  cleanup: () => void;
}

/**
 * Same environment the shell test-suite uses: real CLI, mocked ip/iptables/
 * systemctl/ping, and a throwaway GM_ETC. Nothing here stubs the CLI itself -
 * the API tests exercise the actual gre-manager scripts.
 */
export function makeSandbox(): Sandbox {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gm-web-test-"));
  const etc = path.join(tmp, "etc");
  const logDir = path.join(tmp, "log");
  fs.mkdirSync(etc, { recursive: true });
  fs.mkdirSync(logDir, { recursive: true });
  fs.mkdirSync(path.join(tmp, "systemd"), { recursive: true });

  process.env.GM_ETC = etc;
  process.env.GM_LOG_DIR = logDir;
  process.env.GM_SYSTEMD_DIR = path.join(tmp, "systemd");
  process.env.GM_LOCK_FILE = path.join(tmp, "lock");
  process.env.GM_SYSCTL_FILE = path.join(tmp, "sysctl.conf");
  process.env.GM_BIN_DIR = path.join(tmp, "bin");
  process.env.GM_ALLOW_NONROOT = "1";
  process.env.GM_BIN = path.join(repoRoot, "gre-manager");
  process.env.MOCK_IP_STATE = path.join(tmp, "mock-ip");
  process.env.MOCK_IPT_STATE = path.join(tmp, "mock-ipt");
  process.env.MOCK_SYSTEM_STATE = path.join(tmp, "mock-sys");
  process.env.MOCK_PUBLIC_IP = "198.51.100.1";
  process.env.PATH = `${path.join(repoRoot, "tests/mockbin")}:${process.env.PATH ?? ""}`;
  process.env.GM_WEB_HOST = "127.0.0.1";
  process.env.GM_WEB_PUBLIC_URL = "";
  process.env.GM_WEB_LOG_LEVEL = "silent";

  fs.writeFileSync(
    path.join(etc, "config.json"),
    JSON.stringify({ range: "10.10.0.0/16", mtu: 1390, ttl: 64 }, null, 2),
  );

  return { tmp, etc, logDir, cleanup: () => fs.rmSync(tmp, { recursive: true, force: true }) };
}

export interface Client {
  app: FastifyInstance;
  cookie: string;
  csrf: string;
  get: (url: string) => Promise<LightMyRequestResponse>;
  post: (url: string, body?: unknown, headers?: Record<string, string>) => Promise<LightMyRequestResponse>;
  patch: (url: string, body?: unknown) => Promise<LightMyRequestResponse>;
  del: (url: string) => Promise<LightMyRequestResponse>;
}

export function cli(args: string[], opts: { stdin?: string } = {}): { code: number; out: string } {
  try {
    const out = execFileSync(process.env.GM_BIN!, args, {
      input: opts.stdin ?? "",
      encoding: "utf8",
      env: process.env,
      stdio: ["pipe", "pipe", "pipe"],
    });
    return { code: 0, out };
  } catch (e) {
    const err = e as { status?: number; stdout?: string; stderr?: string };
    return { code: err.status ?? 1, out: `${err.stdout ?? ""}${err.stderr ?? ""}` };
  }
}

export function setupToken(): string {
  const file = path.join(process.env.GM_ETC!, "web", "setup.token");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const token = "test-setup-token-0123456789";
  fs.writeFileSync(file, token + "\n", { mode: 0o600 });
  return token;
}

export async function bootApp(): Promise<FastifyInstance> {
  const mod = await import("../server/app.ts");
  return mod.buildApp({ logger: false });
}

export async function signIn(app: FastifyInstance, password = "correct horse battery"): Promise<Client> {
  const token = setupToken();
  const setup = await app.inject({
    method: "POST",
    url: "/api/auth/setup",
    payload: { username: "admin", password, setup_token: token },
  });
  if (setup.statusCode !== 200) throw new Error(`setup failed: ${setup.body}`);
  const setCookie = setup.headers["set-cookie"] as string;
  const cookie = setCookie.split(";")[0]!;
  const csrf = (JSON.parse(setup.body) as { data: { csrf_token: string } }).data.csrf_token;

  const client: Client = {
    app,
    cookie,
    csrf,
    get: (url) => app.inject({ method: "GET", url, headers: { cookie: client.cookie } }),
    post: (url, body, headers = {}) =>
      app.inject({
        method: "POST",
        url,
        headers: {
          cookie: client.cookie,
          "x-csrf-token": client.csrf,
          "content-type": "application/json",
          ...headers,
        },
        payload: (body ?? {}) as object,
      }),
    patch: (url, body) =>
      app.inject({
        method: "PATCH",
        url,
        headers: { cookie: client.cookie, "x-csrf-token": client.csrf, "content-type": "application/json" },
        payload: (body ?? {}) as object,
      }),
    del: (url) =>
      app.inject({ method: "DELETE", url, headers: { cookie: client.cookie, "x-csrf-token": client.csrf } }),
  };
  return client;
}

export interface JobPayload {
  id: string;
  status: string;
  exit_code: number | null;
  error: string | null;
  result?: Record<string, unknown>;
}

export async function waitJob(client: Client, jobId: string, timeoutMs = 60_000): Promise<JobPayload> {
  const deadline = Date.now() + timeoutMs;
  let delay = 100;
  for (;;) {
    const res = await client.get(`/api/jobs/${jobId}`);
    if (res.statusCode === 429) throw new Error(`job polling hit the panel rate limit: ${res.body}`);
    if (res.statusCode !== 200) throw new Error(`job lookup failed: ${res.body}`);
    const job = (JSON.parse(res.body) as { data: JobPayload }).data;
    if (job.status !== "queued" && job.status !== "running") return job;
    if (Date.now() > deadline) throw new Error(`job ${jobId} did not finish: ${JSON.stringify(job)}`);
    await new Promise((r) => setTimeout(r, delay));
    delay = Math.min(delay * 2, 500);
  }
}

/** Runs the action behind a POST and returns the finished job. */
export async function runAction(
  client: Client,
  url: string,
  body?: unknown,
  headers?: Record<string, string>,
): Promise<JobPayload> {
  const res = await client.post(url, body, headers);
  if (res.statusCode !== 200 && res.statusCode !== 202) {
    throw new Error(`POST ${url} -> ${res.statusCode}: ${res.body}`);
  }
  const { data } = JSON.parse(res.body) as { data: { job: JobPayload } };
  return waitJob(client, data.job.id);
}

export function expectedFailed<T>(job: JobPayload): T {
  if (job.status !== "failed") throw new Error(`expected failure, got ${job.status}: ${JSON.stringify(job)}`);
  return job as unknown as T;
}

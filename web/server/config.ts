import fs from "node:fs";
import os from "node:os";
import path from "node:path";

function env(name: string, fallback: string): string {
  const v = process.env[name];
  return v === undefined || v === "" ? fallback : v;
}

const GM_ETC = env("GM_ETC", "/etc/gre-manager");

/**
 * Paths mirror core/config.sh exactly. The web tier never creates its own
 * database: it reads the very JSON files the CLI writes and mutates through
 * the CLI, so both surfaces always see the same state.
 */
export const paths = {
  etc: GM_ETC,
  tunnels: path.join(GM_ETC, "tunnels"),
  servers: path.join(GM_ETC, "servers"),
  xui: path.join(GM_ETC, "xui"),
  panels: path.join(GM_ETC, "xui", "panels"),
  inbounds: path.join(GM_ETC, "xui", "inbounds"),
  outbounds: path.join(GM_ETC, "xui", "outbounds"),
  mappings: path.join(GM_ETC, "xui", "mappings"),
  backups: path.join(GM_ETC, "backups"),
  state: path.join(GM_ETC, "state"),
  config: path.join(GM_ETC, "config.json"),
  allocations: path.join(GM_ETC, "state", "allocations.json"),
  logFile: path.join(env("GM_LOG_DIR", "/var/log/gre-manager"), "gre-manager.log"),
  web: path.join(GM_ETC, "web"),
  webAuth: path.join(GM_ETC, "web", "auth.json"),
  webSessions: path.join(GM_ETC, "web", "sessions.json"),
  webJobs: path.join(GM_ETC, "web", "jobs"),
  webAudit: path.join(GM_ETC, "web", "audit.jsonl"),
  webSettings: path.join(GM_ETC, "web", "settings.json"),
  systemdDir: env("GM_SYSTEMD_DIR", "/etc/systemd/system"),
  lockFile: env("GM_LOCK_FILE", "/run/gre-manager.lock"),
};

export const config = {
  host: env("GM_WEB_HOST", "127.0.0.1"),
  // PORT is what a hosting preview sets; GM_WEB_PORT stays the panel's own knob.
  port: Number(env("PORT", env("GM_WEB_PORT", "8787"))),
  /** Public origin used for the cookie Secure flag decision, e.g. https://gm.example.com */
  publicUrl: env("GM_WEB_PUBLIC_URL", ""),
  trustProxy: env("GM_WEB_TRUST_PROXY", "false") === "true",
  sessionTtlMs: Number(env("GM_WEB_SESSION_TTL", String(12 * 3600))) * 1000,
  maxSessions: 20,
  jobRetentionMs: Number(env("GM_WEB_JOB_RETENTION", String(7 * 24 * 3600))) * 1000,
  cliPath: env("GM_BIN", "/usr/local/bin/gre-manager"),
  cliTimeoutMs: Number(env("GM_WEB_CLI_TIMEOUT", "600")) * 1000,
  hostname: os.hostname(),
  /** The version this build was stamped with - never a constant in the source. */
  version: env(
    "GM_WEB_VERSION",
    (() => {
      const here = path.dirname(new URL(import.meta.url).pathname);
      for (const file of [path.join(here, "../VERSION"), path.join(here, "VERSION"), path.join(here, "../../VERSION")]) {
        try {
          const v = fs.readFileSync(file, "utf8").split("\n")[0]?.trim();
          if (v) return v;
        } catch {
          /* next candidate */
        }
      }
      return "0.0.0-unknown";
    })(),
  ),
  /** Directory the built SPA is served from */
  staticDir: env("GM_WEB_STATIC", path.resolve(path.dirname(new URL(import.meta.url).pathname), "../client")),
};

export const defaults = {
  range: "10.10.0.0/16",
  mtu: 1390,
  ttl: 64,
  pingCount: 3,
  backupKeep: 10,
  logLevel: "info",
  installSource: "",
  forwardStrategy: "AsIs",
} as const;

export function ensureWebDirs(): void {
  for (const dir of [paths.web, paths.webJobs]) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
}

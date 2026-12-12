import fs from "node:fs";
import path from "node:path";
import { config, paths } from "./config.ts";
import { cliVersion } from "./routes/inventory.ts";

/**
 * The version report. Every value comes from something real on this host: the
 * stamps written at build time, the CLI's own VERSION file, and the API schema
 * that ships with the panel. Nothing here falls back to a made-up version - a
 * missing stamp is reported as null so a stale install stays visible.
 */

export interface ComponentVersion {
  key: string;
  version: string | null;
  detail?: string | null;
}

export interface VersionReport {
  installed: string | null;
  latest: string | null;
  check: "ok" | "failed";
  check_error: string | null;
  checked_at: number | null;
  update_available: boolean;
  status: "up_to_date" | "update_available" | "mismatch" | "check_failed" | "update_failed" | "unknown";
  components: ComponentVersion[];
  mismatch: boolean;
  build: { id: string | null; commit: string | null; built_at: string | null };
  last_update: {
    result: "success" | "failed";
    from: string | null;
    to: string | null;
    at: string | null;
    commit: string | null;
    reason: string | null;
  } | null;
  release: { tag: string; url: string | null; notes: string | null } | null;
}

const REPO = "HonorPing/gre-manager";
const CACHE_MS = 10 * 60 * 1000;
const FETCH_TIMEOUT_MS = 5000;

function readTrim(file: string): string | null {
  try {
    const v = fs.readFileSync(file, "utf8").split("\n")[0]?.trim();
    return v ? v : null;
  } catch {
    return null;
  }
}

function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as T;
  } catch {
    return null;
  }
}

/** <root>/dist/server and <root>/dist/client sit under the panel's app root. */
export function appRoot(): string {
  return path.resolve(config.staticDir, "..", "..");
}

function apiSchemaVersion(): string | null {
  for (const file of [path.join(appRoot(), "openapi.yaml"), path.join(appRoot(), "..", "web", "openapi.yaml")]) {
    try {
      const head = fs.readFileSync(file, "utf8").slice(0, 2000);
      const m = /^\s*version:\s*"?([0-9][^"\s]*)"?/m.exec(head);
      if (m?.[1]) return m[1];
    } catch {
      /* next candidate */
    }
  }
  return null;
}

function miniAppVersion(): string | null {
  for (const file of [
    path.join(appRoot(), "mini-app", "dist", "VERSION"),
    path.join(appRoot(), "..", "mini-app", "dist", "VERSION"),
    path.join(appRoot(), "mini-app", "package.json"),
    path.join(appRoot(), "..", "mini-app", "package.json"),
  ]) {
    if (file.endsWith("package.json")) {
      const pkg = readJson<{ version?: string }>(file);
      if (pkg?.version) return pkg.version;
      continue;
    }
    const v = readTrim(file);
    if (v) return v;
  }
  return null;
}

/** Data files carry their own schema version; report the highest one on disk. */
export function dbSchemaVersion(): number | null {
  let max: number | null = null;
  const files = [paths.allocations, path.join(paths.etc, "config.json")];
  for (const file of files) {
    const raw = readJson<{ version?: unknown }>(file);
    const v = typeof raw?.version === "number" ? raw.version : null;
    if (v != null && (max == null || v > max)) max = v;
  }
  return max;
}

export function componentVersions(): ComponentVersion[] {
  const root = appRoot();
  const server = readTrim(path.join(root, "dist", "server", "VERSION"));
  const client = readTrim(path.join(root, "dist", "client", "VERSION"));
  const build = readJson<{ id?: string; commit?: string; built_at?: string }>(path.join(root, "dist", "client", "build.json"));
  let cli: string | null = null;
  try {
    cli = cliVersion();
  } catch {
    cli = null;
  }
  const db = dbSchemaVersion();
  return [
    { key: "cli", version: cli, detail: "gre-manager + core/*.sh" },
    { key: "web_backend", version: server, detail: "dist/server" },
    { key: "web_frontend", version: client, detail: "dist/client" },
    { key: "web_assets", version: client, detail: build?.id ?? null },
    { key: "api_schema", version: apiSchemaVersion(), detail: "openapi.yaml" },
    { key: "mini_app", version: miniAppVersion(), detail: "mini-app" },
    { key: "db_schema", version: db != null ? String(db) : null, detail: "data files" },
  ];
}

export function compareVersions(a: string, b: string): number {
  const pa = a.replace(/^v/, "").split(/[.-]/).map((x) => Number.parseInt(x, 10) || 0);
  const pb = b.replace(/^v/, "").split(/[.-]/).map((x) => Number.parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d > 0 ? 1 : -1;
  }
  return 0;
}

interface LatestCache {
  version: string | null;
  commit: string | null;
  url: string | null;
  notes: string | null;
  error: string | null;
  at: number;
}

function cacheFile(): string {
  return path.join(paths.web, "latest-version.json");
}

function readCache(): LatestCache | null {
  const c = readJson<LatestCache>(cacheFile());
  return c && typeof c.at === "number" ? c : null;
}

function writeCache(c: LatestCache): void {
  try {
    fs.mkdirSync(paths.web, { recursive: true });
    fs.writeFileSync(cacheFile(), JSON.stringify(c));
  } catch {
    /* the cache is best-effort */
  }
}

async function fetchJson(url: string): Promise<unknown> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { accept: "application/vnd.github+json", "user-agent": "gre-manager-web" },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Latest release/tag from GitHub, cached on disk for ten minutes so a restart or
 * a page refresh does not re-ask. When GitHub is unreachable the result carries
 * the error and a null version: the caller must never show a made-up "latest".
 */
export async function latestVersion(force = false): Promise<{
  version: string | null;
  commit: string | null;
  url: string | null;
  notes: string | null;
  error: string | null;
  at: number | null;
}> {
  const cached = readCache();
  if (!force && cached && Date.now() - cached.at < CACHE_MS) {
    return { ...cached };
  }
  let cache: LatestCache;
  let releaseError: unknown = null;
  try {
    const release = (await fetchJson(`https://api.github.com/repos/${REPO}/releases/latest`)) as {
      tag_name?: string;
      target_commitish?: string;
      html_url?: string;
      body?: string;
    };
    const tag = (release.tag_name ?? "").replace(/^v/, "");
    if (!tag) throw new Error("release has no tag");
    cache = {
      version: tag,
      commit: release.target_commitish ?? null,
      url: release.html_url ?? null,
      notes: release.body ?? null,
      error: null,
      at: Date.now(),
    };
  } catch (e) {
    releaseError = e;
    try {
      const tags = (await fetchJson(`https://api.github.com/repos/${REPO}/tags?per_page=1`)) as Array<{
        name?: string;
        commit?: { sha?: string };
      }>;
      const raw = tags?.[0]?.name ?? "";
      const name = raw.replace(/^v/, "");
      if (!name) throw new Error("no tags");
      cache = {
        version: name,
        commit: tags[0]?.commit?.sha ?? null,
        url: `https://github.com/${REPO}/releases/tag/${raw}`,
        notes: null,
        error: null,
        at: Date.now(),
      };
    } catch {
      cache = {
        version: null,
        commit: null,
        url: null,
        notes: null,
        error: releaseError instanceof Error ? releaseError.message : String(releaseError),
        at: Date.now(),
      };
    }
  }
  writeCache(cache);
  return { ...cache };
}

export function lastUpdate(): VersionReport["last_update"] {
  const raw = readJson<{ result?: string; from?: string; to?: string; at?: string; commit?: string; reason?: string }>(
    path.join(paths.web, "update.json"),
  );
  if (!raw || (raw.result !== "success" && raw.result !== "failed")) return null;
  return {
    result: raw.result,
    from: raw.from ?? null,
    to: raw.to ?? null,
    at: raw.at ?? null,
    commit: raw.commit ?? null,
    reason: raw.reason ?? null,
  };
}

export async function versionReport(opts: { refresh?: boolean } = {}): Promise<VersionReport> {
  const components = componentVersions();
  const byKey = (k: string) => components.find((c) => c.key === k)?.version ?? null;
  const installed = byKey("web_backend") ?? byKey("cli");
  const build = readJson<{ id?: string; commit?: string; built_at?: string }>(path.join(appRoot(), "dist", "client", "build.json"));
  const last = lastUpdate();
  const latest = await latestVersion(opts.refresh === true);

  const stamps = ["cli", "web_backend", "web_frontend", "api_schema"]
    .map((k) => byKey(k))
    .filter((v): v is string => Boolean(v));
  const mismatch = new Set(stamps.map((v) => v.replace(/^v/, ""))).size > 1;

  let status: VersionReport["status"];
  if (mismatch) status = "mismatch";
  else if (last?.result === "failed") status = "update_failed";
  else if (latest.version && installed && compareVersions(latest.version, installed) > 0) status = "update_available";
  else if (latest.version && installed && compareVersions(latest.version, installed) === 0) status = "up_to_date";
  else if (!latest.version) status = "check_failed";
  else status = "unknown";

  return {
    installed,
    latest: latest.version,
    check: latest.version ? "ok" : "failed",
    check_error: latest.error,
    checked_at: latest.at,
    update_available: status === "update_available",
    status,
    components,
    mismatch,
    build: { id: build?.id ?? null, commit: build?.commit ?? null, built_at: build?.built_at ?? null },
    last_update: last,
    release: latest.version ? { tag: latest.version, url: latest.url, notes: latest.notes } : null,
  };
}

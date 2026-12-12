import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { paths, defaults } from "../config.ts";
import { spawn } from "node:child_process";

export interface TunnelRecord {
  name: string;
  role?: string;
  schema_version?: number;
  server_iran?: string;
  server_foreign?: string;
  managed_locally?: boolean;
  interface?: string;
  interface_iran?: string;
  interface_foreign?: string;
  local_public_ip?: string;
  remote_public_ip?: string;
  local_ip?: string;
  remote_ip?: string;
  subnet?: string;
  mtu?: number;
  ttl?: number;
  key?: number | null;
  status?: string;
  created_at?: string;
  updated_at?: string;
}

export interface PanelRecord {
  name: string;
  host?: string;
  port?: number;
  base_path?: string;
  scheme?: string;
  username?: string;
  password?: string;
  api_token?: string;
  insecure?: boolean;
  role?: string;
  public_ip?: string;
  created_at?: string;
}

export interface InboundRecord {
  name: string;
  panel?: string;
  id?: number;
  tag?: string;
  kind?: string;
  protocol?: string;
  port?: number;
  network?: string;
  security?: string;
  flow?: string;
  sni?: string;
  uuid?: string;
  target_address?: string;
  target_port?: number;
  follow_redirect?: boolean;
  gre_tunnel?: string | null;
  remark?: string;
  link?: string;
  created_at?: string;
}

export interface OutboundRecord {
  name: string;
  panel?: string;
  tag?: string;
  gre_tunnel?: string;
  original_address?: string;
  original_port?: number;
  address?: string;
  uuid?: string;
  network?: string;
  security?: string;
  outbound?: Record<string, unknown>;
  linked_vless?: string;
  mapping?: string;
  created_at?: string;
}

export interface MappingRecord {
  name: string;
  gre_tunnel?: string;
  panel?: string;
  inbound_tag?: string;
  outbound_tag?: string;
  routing_rule?: string;
  inbound_port?: number;
  remote_service?: number;
  description?: string;
  status?: string;
  created_at?: string;
}

async function readJson<T>(file: string): Promise<T | null> {
  try {
    const raw = await fsp.readFile(file, "utf8");
    if (!raw.trim()) return null;
    return JSON.parse(raw) as T;
  } catch (e) {
    const err = e as NodeJS.ErrnoException;
    if (err.code === "ENOENT") return null;
    throw new Error(`خواندن ${path.basename(file)} ناموفق بود: ${err.message}`);
  }
}

async function listRecords<T extends { name: string }>(dir: string): Promise<T[]> {
  let entries: string[];
  try {
    entries = await fsp.readdir(dir);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
  const out: T[] = [];
  for (const entry of entries) {
    if (!entry.endsWith(".json") || entry.startsWith(".")) continue;
    const rec = await readJson<T>(path.join(dir, entry));
    if (rec && typeof rec.name === "string") out.push(rec);
    else if (rec && typeof (rec as any).tag === "string") out.push({ ...(rec as any), name: (rec as any).tag });
  }
  out.sort((a, b) => a.name.localeCompare(b.name));
  return out;
}

/* ---------- systemd / interface state (same sources the CLI reads) ---------- */

let stateCache: { at: number; value: Map<string, ServiceState> } | null = null;

export interface ServiceState {
  active: string;
  enabled: string;
}

export function systemctlIsActive(unit: string): Promise<string> {
  return new Promise((resolve) => {
    const child = spawn("systemctl", ["is-active", unit], { stdio: ["ignore", "pipe", "ignore"] });
    let out = "";
    child.stdout?.on("data", (b: Buffer) => (out += b.toString()));
    child.on("error", () => resolve("unknown"));
    child.on("close", () => resolve(out.trim() || "inactive"));
  });
}

export async function unitStates(units: string[]): Promise<Map<string, ServiceState>> {
  const now = Date.now();
  if (stateCache && now - stateCache.at < 2000) return stateCache.value;
  const map = new Map<string, ServiceState>();
  await Promise.all(
    units.map(async (u) => {
      const active = await systemctlIsActive(u);
      map.set(u, { active, enabled: "unknown" });
    }),
  );
  stateCache = { at: now, value: map };
  return map;
}

export function ifaceState(iface: string | undefined): "up" | "down" | "missing" {
  if (!iface) return "missing";
  try {
    const state = fs.readFileSync(`/sys/class/net/${iface}/operstate`, "utf8").trim();
    return state === "up" ? "up" : "down";
  } catch {
    return fs.existsSync("/sys/class/net") ? "missing" : "missing";
  }
}

/* ---------- resources ---------- */

export interface ServerRecord {
  id?: string;
  name: string;
  role: "iran" | "foreign";
  public_ip: string;
  os?: string | null;
  os_version?: string | null;
  status?: string;
  status_checked_at?: string | null;
  ssh?: { enabled?: boolean; host?: string; port?: number; user?: string; key?: string };
  notes?: string;
  schema_version?: number;
  created_at?: string;
  updated_at?: string;
}

export const store = {
  listTunnels: () => listRecords<TunnelRecord>(paths.tunnels),
  getTunnel: (name: string) => readJson<TunnelRecord>(path.join(paths.tunnels, `${name}.json`)),
  listServers: async () => {
    const out = await listRecords<ServerRecord>(paths.servers);
    return out.map((s) => ({ ...s, id: s.id ?? s.name }));
  },
  getServer: async (id: string) => {
    const rec = await readJson<ServerRecord>(path.join(paths.servers, `${id}.json`));
    return rec ? { ...rec, id: rec.id ?? rec.name } : null;
  },
  listPanels: () => listRecords<PanelRecord>(paths.panels),
  getPanel: (name: string) => readJson<PanelRecord>(path.join(paths.panels, `${name}.json`)),
  listInbounds: () => listRecords<InboundRecord>(paths.inbounds),
  getInbound: (name: string) => readJson<InboundRecord>(path.join(paths.inbounds, `${name}.json`)),
  listOutbounds: () => listRecords<OutboundRecord>(paths.outbounds),
  getOutbound: (name: string) => readJson<OutboundRecord>(path.join(paths.outbounds, `${name}.json`)),
  listMappings: () => listRecords<MappingRecord>(paths.mappings),
  getMapping: (name: string) => readJson<MappingRecord>(path.join(paths.mappings, `${name}.json`)),
  getConfig: () => readJson<Record<string, unknown>>(paths.config),
  getAllocations: () => readJson<{ range?: string; used?: Record<string, unknown> }>(paths.allocations),
};

export async function effectiveConfig(): Promise<Record<string, unknown>> {
  const cfg = (await store.getConfig()) ?? {};
  const alloc = await store.getAllocations();
  return {
    range: (cfg.range as string) ?? alloc?.range ?? defaults.range,
    mtu: (cfg.mtu as number) ?? defaults.mtu,
    ttl: (cfg.ttl as number) ?? defaults.ttl,
    ping_count: (cfg.ping_count as number) ?? defaults.pingCount,
    backup_keep: (cfg.backup_keep as number) ?? defaults.backupKeep,
    log_level: (cfg.log_level as string) ?? defaults.logLevel,
    install_source: (cfg.install_source as string) ?? defaults.installSource,
    forward_strategy: (cfg.forward_strategy as string) ?? defaults.forwardStrategy,
    ...cfg,
  };
}

/** Panel passwords and API tokens never leave the server. */
export function redactPanel(p: PanelRecord) {
  const { password, api_token, ...rest } = p;
  return {
    ...rest,
    has_password: Boolean(password),
    has_api_token: Boolean(api_token),
  };
}

export interface BackupFile {
  name: string;
  size: number;
  created_at: string;
  kind: "archive" | "dir";
}

export async function listBackups(): Promise<BackupFile[]> {
  let entries: string[];
  try {
    entries = await fsp.readdir(paths.backups);
  } catch {
    return [];
  }
  const out: BackupFile[] = [];
  for (const entry of entries) {
    const full = path.join(paths.backups, entry);
    const st = await fsp.stat(full).catch(() => null);
    if (!st) continue;
    if (!/\.(tar\.gz|tgz)$/.test(entry) && !st.isDirectory()) continue;
    out.push({
      name: entry,
      size: st.size,
      created_at: st.mtime.toISOString(),
      kind: st.isDirectory() ? "dir" : "archive",
    });
  }
  out.sort((a, b) => b.created_at.localeCompare(a.created_at));
  return out;
}

export function safeBackupPath(name: string): string | null {
  if (!/^[A-Za-z0-9._-]+$/.test(name)) return null;
  const full = path.resolve(paths.backups, name);
  if (!full.startsWith(path.resolve(paths.backups) + path.sep)) return null;
  if (!fs.existsSync(full)) return null;
  return full;
}

export async function tailLog(lines: number, file = paths.logFile): Promise<string[]> {
  try {
    const st = await fsp.stat(file);
    const size = st.size;
    const chunk = 256 * 1024;
    const start = Math.max(0, size - chunk);
    const fh = await fsp.open(file, "r");
    try {
      const buf = Buffer.alloc(size - start);
      await fh.read(buf, 0, buf.length, start);
      const all = buf.toString("utf8").split("\n").filter(Boolean);
      return all.slice(-lines);
    } finally {
      await fh.close();
    }
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
}

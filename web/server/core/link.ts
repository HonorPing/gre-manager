import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import { paths } from "../config.ts";
import { atomicWriteJson, readJsonFile } from "../lib/fsx.ts";
import { store, type ServerRecord } from "./store.ts";

export interface PeerLink {
  url: string;
  label?: string;
  /** Token accepted by the peer panel */
  token?: string;
  last_sync_at?: string;
  last_error?: string;
  servers_sent?: number;
  servers_received?: number;
}

export interface LinkState {
  /** Shared secret other panels must present to push servers here */
  token: string;
  peers: PeerLink[];
  updated_at?: string;
}

const linkFile = path.join(paths.web, "link.json");

function emptyState(): LinkState {
  return { token: crypto.randomBytes(24).toString("hex"), peers: [] };
}

export async function readLinkState(): Promise<LinkState> {
  const raw = await readJsonFile<LinkState>(linkFile);
  if (!raw || typeof raw.token !== "string" || raw.token.length < 16) return emptyState();
  return { ...raw, peers: Array.isArray(raw.peers) ? raw.peers : [] };
}

/** Token, creating and persisting one on first use so both sides can copy it. */
export async function ensureLinkToken(): Promise<string> {
  const state = await readLinkState();
  if (!fs.existsSync(linkFile)) await saveLinkState(state);
  return state.token;
}

export async function saveLinkState(state: LinkState): Promise<void> {
  await fsp.mkdir(paths.web, { recursive: true, mode: 0o700 });
  await atomicWriteJson(linkFile, { ...state, updated_at: new Date().toISOString() }, 0o600);
}

export async function rotateLinkToken(): Promise<string> {
  const state = await readLinkState();
  state.token = crypto.randomBytes(24).toString("hex");
  await saveLinkState(state);
  return state.token;
}

export function normaliseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(trimmed)) return `https://${trimmed}`;
  return trimmed;
}

interface JsonResponse {
  status: number;
  body: unknown;
}

/**
 * Small JSON request helper. Peer panels on a bare IP use a self-signed
 * certificate, so TLS verification is relaxed for peer links; the shared
 * token is what authenticates them.
 */
function requestJson(
  url: string,
  init: { method: "GET" | "POST"; token?: string; body?: unknown; timeoutMs?: number },
): Promise<JsonResponse> {
  const parsed = new URL(url);
  const payload = init.body === undefined ? undefined : Buffer.from(JSON.stringify(init.body));
  const opts: https.RequestOptions = {
    method: init.method,
    hostname: parsed.hostname,
    port: parsed.port || (parsed.protocol === "https:" ? 443 : 80),
    path: `${parsed.pathname}${parsed.search}`,
    headers: {
      accept: "application/json",
      ...(init.token ? { "x-panel-token": init.token } : {}),
      ...(payload ? { "content-type": "application/json", "content-length": String(payload.length) } : {}),
    },
    timeout: init.timeoutMs ?? 8000,
  };
  const transport = parsed.protocol === "https:" ? https : http;
  return new Promise((resolve, reject) => {
    const req = (transport as typeof https).request(
      parsed.protocol === "https:" ? { ...opts, rejectUnauthorized: false } : opts,
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let body: unknown = null;
          try {
            body = text ? JSON.parse(text) : null;
          } catch {
            body = text;
          }
          resolve({ status: res.statusCode ?? 0, body });
        });
      },
    );
    req.on("timeout", () => req.destroy(new Error("peer timed out")));
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

export async function fetchPeerServers(peer: PeerLink): Promise<ServerRecord[]> {
  const res = await requestJson(`${normaliseUrl(peer.url)}/api/peer/servers`, { method: "GET", token: peer.token });
  if (res.status === 401 || res.status === 403) throw new Error("peer rejected the token");
  if (res.status !== 200) throw new Error(`peer answered HTTP ${res.status}`);
  const body = res.body as { data?: { servers?: ServerRecord[] } } | null;
  const list = body?.data?.servers;
  if (!Array.isArray(list)) throw new Error("peer sent no server list");
  return list;
}

/** Merge records received from a peer into the local server directory. */
export async function mergeServers(incoming: ServerRecord[]): Promise<{ accepted: number; updated: number; skipped: number }> {
  await fsp.mkdir(paths.servers, { recursive: true, mode: 0o700 });
  let accepted = 0;
  let updated = 0;
  let skipped = 0;
  for (const rec of incoming) {
    const id = (rec?.id ?? rec?.name ?? "").toString();
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(id)) {
      skipped += 1;
      continue;
    }
    const existing = await store.getServer(id);
    const incomingStamp = Date.parse(rec.updated_at ?? "") || 0;
    const existingStamp = Date.parse(existing?.updated_at ?? existing?.created_at ?? "") || 0;
    if (existing && existingStamp > incomingStamp) {
      skipped += 1;
      continue;
    }
    const clean: ServerRecord = {
      ...rec,
      id,
      name: rec.name || id,
      role: rec.role === "foreign" ? "foreign" : "iran",
      public_ip: (rec.public_ip ?? "").toString(),
      updated_at: rec.updated_at ?? new Date().toISOString(),
    };
    delete clean.ssh;
    const target = path.join(paths.servers, `${id}.json`);
    await atomicWriteJson(target, clean, 0o600);
    if (existing) updated += 1;
    else accepted += 1;
  }
  return { accepted, updated, skipped };
}

/** Push this panel's servers to a peer, pulling theirs back in the same round trip. */
export async function syncWithPeer(peer: PeerLink): Promise<PeerLink> {
  let result: PeerLink = { ...peer, url: normaliseUrl(peer.url) };
  try {
    const theirs = await fetchPeerServers(result);
    const merged = await mergeServers(theirs);
    const mine = await store.listServers();
    const push = await requestJson(`${result.url}/api/peer/servers`, {
      method: "POST",
      token: result.token,
      body: { servers: mine },
    });
    if (push.status === 401 || push.status === 403) throw new Error("peer rejected the token");
    if (push.status !== 200) throw new Error(`peer answered HTTP ${push.status}`);
    result = {
      ...result,
      last_sync_at: new Date().toISOString(),
      last_error: undefined,
      servers_sent: mine.length,
      servers_received: merged.accepted + merged.updated,
    };
  } catch (err) {
    result = { ...result, last_error: (err as Error).message, last_sync_at: new Date().toISOString() };
  }
  return result;
}

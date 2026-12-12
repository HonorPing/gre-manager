import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { errors } from "../errors.ts";
import {
  ensureLinkToken,
  mergeServers,
  normaliseUrl,
  readLinkState,
  rotateLinkToken,
  saveLinkState,
  syncWithPeer,
  type PeerLink,
} from "../core/link.ts";
import { store, type ServerRecord } from "../core/store.ts";
import { audit } from "../audit.ts";

const peerSchema = z.object({
  url: z.string().min(3).max(300),
  token: z.string().min(8).max(200),
  label: z.string().max(80).optional(),
});

const removeSchema = z.object({ url: z.string().min(3).max(300) });

const incomingSchema = z.object({
  servers: z
    .array(
      z.object({
        id: z.string().max(64).optional(),
        name: z.string().max(64).optional(),
        role: z.string().max(16).optional(),
        public_ip: z.string().max(64).optional(),
        os: z.string().max(64).nullable().optional(),
        os_version: z.string().max(64).nullable().optional(),
        status: z.string().max(32).optional(),
        status_checked_at: z.string().max(40).nullable().optional(),
        notes: z.string().max(2000).optional(),
        created_at: z.string().max(40).optional(),
        updated_at: z.string().max(40).optional(),
        schema_version: z.number().optional(),
      }),
    )
    .max(500),
});

function tokenFrom(header: unknown): string {
  if (typeof header === "string") return header;
  if (Array.isArray(header) && typeof header[0] === "string") return header[0];
  return "";
}

export async function registerLinkRoutes(app: FastifyInstance): Promise<void> {
  /* ---------- This panel's own link settings ---------- */
  app.get("/api/link", async () => {
    const state = await readLinkState();
    const token = state.token || (await ensureLinkToken());
    return {
      data: {
        token,
        peers: state.peers.map((p) => ({ ...p, token: p.token ? "•••" : undefined })),
      },
    };
  });

  app.post("/api/link/rotate", async (req) => {
    const token = await rotateLinkToken();
    await audit({ actor: "admin", ip: req.ip, method: "POST", path: req.url, action: "link.rotate", result: "ok", status: 200, request_id: req.id });
    return { data: { token } };
  });

  app.post("/api/link/peers", async (req, reply) => {
    const body = peerSchema.parse(req.body);
    const state = await readLinkState();
    const url = normaliseUrl(body.url);
    const peer: PeerLink = { url, token: body.token, ...(body.label ? { label: body.label } : {}) };
    const synced = await syncWithPeer(peer);
    if (synced.last_error) {
      await audit({ actor: "admin", ip: req.ip, method: "POST", path: req.url, action: "link.add", target: url, result: "error", status: 409, request_id: req.id });
      throw ApiErrorPeer(synced.last_error);
    }
    const peers = state.peers.filter((p) => normaliseUrl(p.url) !== url);
    peers.push(synced);
    await saveLinkState({ ...state, peers });
    await audit({ actor: "admin", ip: req.ip, method: "POST", path: req.url, action: "link.add", target: url, result: "ok", status: 200, request_id: req.id });
    reply.code(201);
    return { data: { peer: { ...synced, token: "•••" }, peers: peers.map((p) => ({ ...p, token: "•••" })) } };
  });

  app.post("/api/link/sync", async (req) => {
    const state = await readLinkState();
    const { url } = z.object({ url: z.string().min(3) }).parse(req.body ?? {});
    const target = normaliseUrl(url);
    const peers: PeerLink[] = [];
    for (const peer of state.peers) {
      peers.push(normaliseUrl(peer.url) === target ? await syncWithPeer(peer) : peer);
    }
    await saveLinkState({ ...state, peers });
    return { data: { peers: peers.map((p) => ({ ...p, token: "•••" })) } };
  });

  app.delete("/api/link/peers", async (req) => {
    const { url } = removeSchema.parse(req.query ?? {});
    const state = await readLinkState();
    const target = normaliseUrl(url);
    const peers = state.peers.filter((p) => normaliseUrl(p.url) !== target);
    await saveLinkState({ ...state, peers });
    return { data: { peers: peers.map((p) => ({ ...p, token: "•••" })) } };
  });

  /* ---------- Peer-facing API (token authenticated, no session) ---------- */
  app.get("/api/peer/servers", async (req, reply) => {
    const expected = await ensureLinkToken();
    const given = tokenFrom(req.headers["x-panel-token"]);
    if (!given || given !== expected) {
      reply.code(403);
      return { error: { code: "forbidden", message: "peer token missing or wrong", request_id: req.id } };
    }
    const servers = await store.listServers();
    return { data: { servers: servers.map(({ ssh: _ssh, ...rest }) => rest) } };
  });

  app.post("/api/peer/servers", async (req, reply) => {
    const expected = await ensureLinkToken();
    const given = tokenFrom(req.headers["x-panel-token"]);
    if (!given || given !== expected) {
      reply.code(403);
      return { error: { code: "forbidden", message: "peer token missing or wrong", request_id: req.id } };
    }
    const body = incomingSchema.parse(req.body);
    const merged = await mergeServers(body.servers as ServerRecord[]);
    await audit({ actor: "peer", ip: req.ip, method: "POST", path: req.url, action: "link.ingest", result: "ok", status: 200, request_id: req.id });
    return { data: merged };
  });
}

function ApiErrorPeer(message: string) {
  return errors.conflict(`Could not reach the peer panel: ${message}`);
}

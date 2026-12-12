import crypto from "node:crypto";
import { config, paths } from "../config.ts";
import { atomicWriteJson, readJsonFile } from "../lib/fsx.ts";

export interface SessionRecord {
  /** sha256 of the cookie token - the raw token is never stored */
  id: string;
  csrf: string;
  username: string;
  created_at: number;
  last_seen: number;
  expires_at: number;
  ip: string;
  ua: string;
}

interface SessionFile {
  version: number;
  sessions: SessionRecord[];
}

const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

async function load(): Promise<SessionFile> {
  const f = await readJsonFile<SessionFile>(paths.webSessions);
  return f && Array.isArray(f.sessions) ? f : { version: 1, sessions: [] };
}

async function save(file: SessionFile): Promise<void> {
  await atomicWriteJson(paths.webSessions, file, 0o600);
}

/** Sessions are written atomically; this serialises concurrent requests. */
let queue: Promise<unknown> = Promise.resolve();
function serialize<T>(fn: () => Promise<T>): Promise<T> {
  const next = queue.then(fn, fn);
  queue = next.catch(() => undefined);
  return next;
}

export async function createSession(
  username: string,
  ip: string,
  ua: string,
): Promise<{ token: string; csrf: string; expiresAt: number }> {
  const token = crypto.randomBytes(32).toString("base64url");
  const csrf = crypto.randomBytes(32).toString("base64url");
  const now = Date.now();
  const rec: SessionRecord = {
    id: sha256(token),
    csrf,
    username,
    created_at: now,
    last_seen: now,
    expires_at: now + config.sessionTtlMs,
    ip,
    ua: ua.slice(0, 200),
  };
  await serialize(async () => {
    const file = await load();
    const alive = file.sessions.filter((s) => s.expires_at > now);
    alive.push(rec);
    // Keep the newest N sessions so a stolen cookie cannot be kept alive forever.
    alive.sort((a, b) => b.last_seen - a.last_seen);
    file.sessions = alive.slice(0, config.maxSessions);
    await save(file);
  });
  return { token, csrf, expiresAt: rec.expires_at };
}

export async function findSession(token: string | undefined): Promise<SessionRecord | null> {
  if (!token || token.length < 20) return null;
  const id = sha256(token);
  const file = await load();
  const now = Date.now();
  const rec = file.sessions.find((s) => s.id === id);
  if (!rec) return null;
  if (rec.expires_at <= now) {
    await destroySession(token);
    return null;
  }
  // Sliding expiry, refreshed at most once a minute to avoid a write per request.
  if (now - rec.last_seen > 60_000) {
    rec.last_seen = now;
    rec.expires_at = now + config.sessionTtlMs;
    await serialize(async () => {
      const f = await load();
      const idx = f.sessions.findIndex((s) => s.id === id);
      if (idx >= 0 && f.sessions[idx]) {
        f.sessions[idx] = { ...f.sessions[idx]!, last_seen: rec.last_seen, expires_at: rec.expires_at };
        await save(f);
      }
    });
  }
  return rec;
}

export async function destroySession(token: string | undefined): Promise<void> {
  if (!token) return;
  const id = sha256(token);
  await serialize(async () => {
    const file = await load();
    file.sessions = file.sessions.filter((s) => s.id !== id);
    await save(file);
  });
}

export async function destroyOtherSessions(username: string, keepToken?: string): Promise<void> {
  const keep = keepToken ? sha256(keepToken) : null;
  await serialize(async () => {
    const file = await load();
    file.sessions = file.sessions.filter((s) => s.username !== username || s.id === keep);
    await save(file);
  });
}

export async function purgeExpired(): Promise<number> {
  return serialize(async () => {
    const file = await load();
    const now = Date.now();
    const before = file.sessions.length;
    file.sessions = file.sessions.filter((s) => s.expires_at > now);
    if (file.sessions.length !== before) await save(file);
    return before - file.sessions.length;
  });
}

export function csrfMatches(session: SessionRecord, supplied: string | undefined): boolean {
  if (!supplied) return false;
  const a = Buffer.from(session.csrf);
  const b = Buffer.from(supplied);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

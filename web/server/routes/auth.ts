import type { FastifyInstance } from "fastify";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { config, paths } from "../config.ts";
import { ApiError } from "../errors.ts";
import { loginSchema, setupSchema, changePasswordSchema } from "../schemas.ts";
import { loadAuth, passwordProblem, setPassword, verifyPassword } from "../auth/passwords.ts";
import { createSession, destroyOtherSessions, destroySession } from "../auth/sessions.ts";
import { loginLimiter, loginLockout } from "../lib/rate.ts";
import { audit } from "../audit.ts";
import { SESSION_COOKIE } from "../app.ts";

function setupTokenMatches(supplied: string): boolean {
  const envToken = process.env.GM_WEB_SETUP_TOKEN;
  let stored = envToken ?? "";
  if (!stored) {
    try {
      stored = fs.readFileSync(path.join(paths.web, "setup.token"), "utf8").trim();
    } catch {
      return false;
    }
  }
  if (!stored || stored.length < 16) return false;
  const a = Buffer.from(stored);
  const b = Buffer.from(supplied);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function registerAuthRoutes(app: FastifyInstance): Promise<void> {
  app.post("/api/auth/login", async (req, reply) => {
    const body = loginSchema.parse(req.body);
    const key = `${req.ip}|${body.username}`;
    if (!loginLockout.check(key)) {
      await audit({
        actor: body.username,
        ip: req.ip,
        method: req.method,
        path: req.raw.url ?? "",
        action: "auth.lockout",
        result: "denied",
        status: 429,
        request_id: req.id,
      });
      throw new ApiError("rate_limited", "تلاش‌های ناموفق زیاد بود. ۱۵ دقیقه بعد دوباره تلاش کنید.", {
        retry_after: 900,
      });
    }
    if (!loginLimiter.check(key)) {
      throw new ApiError("rate_limited", "تلاش بیش از حد؛ کمی بعد دوباره امتحان کنید.", {
        retry_after: loginLimiter.retryAfter(key),
      });
    }

    const auth = await loadAuth();
    if (!auth) {
      throw new ApiError("conflict", "هنوز رمز عبوری تنظیم نشده است. ابتدا راه‌اندازی اولیه را کامل کنید.");
    }
    const ok = await verifyPassword(body.username, body.password);
    if (!ok) {
      await audit({
        actor: body.username,
        ip: req.ip,
        method: req.method,
        path: req.raw.url ?? "",
        action: "auth.login",
        result: "denied",
        status: 401,
        request_id: req.id,
      });
      throw new ApiError("unauthorized", "نام کاربری یا رمز عبور اشتباه است.");
    }

    loginLimiter.reset(key);
    loginLockout.reset(key);
    const { token, csrf, expiresAt } = await createSession(body.username, req.ip, req.headers["user-agent"] ?? "");
    reply.setCookie(SESSION_COOKIE, token, {
      path: "/",
      httpOnly: true,
      sameSite: "strict",
      secure: config.publicUrl.startsWith("https://"),
      maxAge: Math.floor((expiresAt - Date.now()) / 1000),
    });
    await audit({
      actor: body.username,
      ip: req.ip,
      method: req.method,
      path: req.raw.url ?? "",
      action: "auth.login",
      result: "ok",
      status: 200,
      request_id: req.id,
    });
    return { data: { username: body.username, csrf_token: csrf, expires_at: new Date(expiresAt).toISOString() } };
  });

  app.get("/api/auth/session", async (req) => {
    if (!req.session) {
      const auth = await loadAuth();
      return { data: { authenticated: false, setup_required: !auth } };
    }
    return {
      data: {
        authenticated: true,
        username: req.session.username,
        csrf_token: req.session.csrf,
        expires_at: new Date(req.session.expires_at).toISOString(),
      },
    };
  });

  app.post("/api/auth/setup", async (req, reply) => {
    const existing = await loadAuth();
    if (existing) throw new ApiError("conflict", "رمز عبور قبلاً تنظیم شده است.");
    const raw = { ...(req.body as Record<string, unknown>) };
    const supplied = typeof raw.setup_token === "string" ? raw.setup_token : "";
    delete raw.setup_token;
    const body = setupSchema.parse(raw);
    if (!setupTokenMatches(supplied)) {
      throw new ApiError("forbidden", "توکن راه‌اندازی نامعتبر است.");
    }
    const problem = passwordProblem(body.password);
    if (problem) throw new ApiError("validation_failed", problem);
    await setPassword(body.username, body.password);
    // One-time: the token file is removed once the admin exists.
    fs.rmSync(path.join(paths.web, "setup.token"), { force: true });
    const { token, csrf, expiresAt } = await createSession(body.username, req.ip, req.headers["user-agent"] ?? "");
    reply.setCookie(SESSION_COOKIE, token, {
      path: "/",
      httpOnly: true,
      sameSite: "strict",
      secure: config.publicUrl.startsWith("https://"),
      maxAge: Math.floor((expiresAt - Date.now()) / 1000),
    });
    await audit({
      actor: body.username,
      ip: req.ip,
      method: req.method,
      path: req.raw.url ?? "",
      action: "auth.setup",
      result: "ok",
      status: 200,
      request_id: req.id,
    });
    return { data: { username: body.username, csrf_token: csrf } };
  });

  app.post("/api/auth/logout", async (req, reply) => {
    await destroySession(req.sessionToken);
    reply.clearCookie(SESSION_COOKIE, { path: "/" });
    await audit({
      actor: req.session?.username ?? "anonymous",
      ip: req.ip,
      method: req.method,
      path: req.raw.url ?? "",
      action: "auth.logout",
      result: "ok",
      status: 200,
      request_id: req.id,
    });
    return { data: { logged_out: true } };
  });

  app.post("/api/auth/password", async (req) => {
    const body = changePasswordSchema.parse(req.body);
    const username = req.session!.username;
    if (!(await verifyPassword(username, body.current))) {
      throw new ApiError("unauthorized", "رمز عبور فعلی اشتباه است.");
    }
    const problem = passwordProblem(body.password);
    if (problem) throw new ApiError("validation_failed", problem);
    await setPassword(username, body.password);
    // Every other browser is signed out; this one gets a fresh session.
    await destroyOtherSessions(username, req.sessionToken);
    await audit({
      actor: username,
      ip: req.ip,
      method: req.method,
      path: req.raw.url ?? "",
      action: "auth.password",
      result: "ok",
      status: 200,
      request_id: req.id,
    });
    return { data: { changed: true } };
  });

  app.get("/api/auth/sessions", async (req) => {
    const { default: fsp } = await import("node:fs/promises");
    const raw = await fsp.readFile(paths.webSessions, "utf8").catch(() => '{"sessions":[]}');
    const file = JSON.parse(raw) as { sessions: Array<{ id: string; created_at: number; last_seen: number; ip: string; ua: string }> };
    const mine = crypto.createHash("sha256").update(req.sessionToken ?? "").digest("hex");
    return {
      data: file.sessions.map((s) => ({
        id: s.id.slice(0, 8),
        current: s.id === mine,
        created_at: new Date(s.created_at).toISOString(),
        last_seen: new Date(s.last_seen).toISOString(),
        ip: s.ip,
        client: s.ua.slice(0, 60),
      })),
    };
  });

  app.post("/api/auth/sessions/revoke", async (req) => {
    const body = z.object({ id: z.string().min(4).max(64) }).strict().parse(req.body);
    const { default: fsp } = await import("node:fs/promises");
    const raw = await fsp.readFile(paths.webSessions, "utf8").catch(() => '{"sessions":[]}');
    const file = JSON.parse(raw) as { sessions: Array<Record<string, unknown>> };
    const before = file.sessions.length;
    file.sessions = file.sessions.filter((s) => !String(s.id).startsWith(body.id));
    await fsp.writeFile(paths.webSessions, JSON.stringify(file, null, 2), { mode: 0o600 });
    return { data: { revoked: before - file.sessions.length } };
  });
}

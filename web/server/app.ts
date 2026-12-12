import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import cookie from "@fastify/cookie";
import fastifyStatic from "@fastify/static";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { ZodError } from "zod";
import { config, ensureWebDirs, paths } from "./config.ts";
import { ApiError } from "./errors.ts";
import { csrfMatches, findSession, type SessionRecord } from "./auth/sessions.ts";
import { loginLimiter, globalLimiter } from "./lib/rate.ts";
import { audit } from "./audit.ts";
import { registerAuthRoutes } from "./routes/auth.ts";
import { registerInventoryRoutes } from "./routes/inventory.ts";
import { registerActionRoutes } from "./routes/actions.ts";
import { registerOpsRoutes } from "./routes/ops.ts";
import { registerJobRoutes } from "./routes/jobs.ts";
import { registerLinkRoutes } from "./routes/link.ts";
import { registerVersionRoutes } from "./routes/version.ts";

declare module "fastify" {
  interface FastifyRequest {
    session: SessionRecord | null;
    sessionToken?: string;
  }
}

export const SESSION_COOKIE = "gm_session";
const PUBLIC_PATHS = new Set([
  "/api/auth/login",
  "/api/auth/session",
  "/api/auth/setup",
  "/api/health",
  "/api/peer/servers",
  "/healthz",
]);

export async function buildApp(opts: { logger?: boolean } = {}): Promise<FastifyInstance> {
  ensureWebDirs();
  const app = Fastify({
    logger:
      opts.logger === false
        ? false
        : {
            level: process.env.GM_WEB_LOG_LEVEL ?? "info",
            redact: ["req.headers.cookie", "req.headers.authorization"],
          },
    genReqId: () => crypto.randomUUID(),
    bodyLimit: 512 * 1024,
    trustProxy: config.trustProxy,
    disableRequestLogging: true,
  });

  await app.register(cookie, { secret: undefined });
  // Actions carry no body; accept an empty JSON body instead of a 400 so the
  // UI can POST without inventing a payload.
  app.addContentTypeParser("application/json", { parseAs: "string" }, (req, body, done) => {
    const raw = typeof body === "string" ? body.trim() : "";
    if (!raw) {
      done(null, {});
      return;
    }
    try {
      done(null, JSON.parse(raw));
    } catch {
      done(new ApiError("validation_failed", "بدنه JSON نامعتبر است."), undefined);
    }
  });
  app.decorateRequest("session", null);

  app.addHook("onRequest", async (req, reply) => {
    req.session = null;
    reply.header("X-Request-Id", req.id);
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("X-Frame-Options", "DENY");
    reply.header("Referrer-Policy", "no-referrer");
    reply.header(
      "Content-Security-Policy",
      "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    );

    const url = req.raw.url ?? "";
    if (!url.startsWith("/api/")) return;

    const ip = req.ip;
    if (!globalLimiter.check(ip)) {
      reply.code(429).send({
        error: { code: "rate_limited", message: "تعداد درخواست‌ها بیش از حد مجاز است.", request_id: req.id },
      });
      return;
    }

    const routePath = url.split("?")[0] ?? "";
    const token = req.cookies[SESSION_COOKIE];
    const session = await findSession(token);
    if (session) {
      req.session = session;
      req.sessionToken = token;
    }
    const publicRoute = PUBLIC_PATHS.has(routePath);
    if (publicRoute && !session) return;
    if (!session) {
      reply.code(401).send({
        error: { code: "unauthorized", message: "برای دسترسی باید وارد شوید.", request_id: req.id },
      });
      return;
    }
    if (publicRoute) return;

    const unsafe = !["GET", "HEAD", "OPTIONS"].includes(req.method);
    if (unsafe) {
      const origin = req.headers.origin;
      if (origin) {
        const allowed = new Set<string>();
        if (config.publicUrl) allowed.add(new URL(config.publicUrl).origin);
        allowed.add(`http://${req.headers.host}`);
        allowed.add(`https://${req.headers.host}`);
        if (!allowed.has(origin)) {
          reply.code(403).send({
            error: { code: "csrf_failed", message: "مبدأ درخواست مجاز نیست.", request_id: req.id },
          });
          return;
        }
      }
      const supplied = req.headers["x-csrf-token"];
      if (typeof supplied !== "string" || !csrfMatches(session, supplied)) {
        reply.code(403).send({
          error: { code: "csrf_failed", message: "توکن CSRF نامعتبر است.", request_id: req.id },
        });
        return;
      }
    }
  });

  app.addHook("onSend", async (req, reply, payload) => {
    if (req.raw.url?.startsWith("/api/")) reply.header("Cache-Control", "no-store");
    return payload;
  });

  app.setErrorHandler((err, req, reply) => {
    const requestId = req.id;
    if (err instanceof ZodError) {
      reply.code(422).send({
        error: {
          code: "validation_failed",
          message: "ورودی نامعتبر است.",
          details: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
          request_id: requestId,
        },
      });
      return;
    }
    if (err instanceof ApiError) {
      reply.code(err.status).send({
        error: { code: err.code, message: err.message, details: err.details, request_id: requestId },
      });
      return;
    }
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    if (status >= 500) req.log.error({ err, requestId }, "unhandled error");
    reply.code(status).send({
      error: {
        code: status === 404 ? "not_found" : "internal",
        message: status >= 500 ? "خطای داخلی سرور." : (err as Error).message,
        request_id: requestId,
      },
    });
  });

  app.setNotFoundHandler((req, reply) => {
    if (req.raw.url?.startsWith("/api/")) {
      reply.code(404).send({ error: { code: "not_found", message: "مسیر یافت نشد.", request_id: req.id } });
      return;
    }
    const index = path.join(config.staticDir, "index.html");
    if (fs.existsSync(index)) reply.type("text/html").send(fs.readFileSync(index));
    else reply.code(503).type("text/html").send(setupPage());
  });

  app.get("/healthz", async () => ({ status: "ok", version: config.version }));
  app.get("/api/health", async () => ({ status: "ok", version: config.version }));

  await registerAuthRoutes(app);
  await registerInventoryRoutes(app);
  await registerActionRoutes(app);
  await registerOpsRoutes(app);
  await registerJobRoutes(app);
  await registerLinkRoutes(app);
  await registerVersionRoutes(app);

  if (fs.existsSync(config.staticDir)) {
    await app.register(fastifyStatic, {
      root: config.staticDir,
      prefix: "/",
      index: ["index.html"],
      maxAge: "1h",
      setHeaders: (res, filePath) => {
        if (filePath.endsWith("index.html")) res.setHeader("Cache-Control", "no-store");
      },
    });
  }

  return app;
}

function setupPage(): string {
  return `<!doctype html><html lang="fa" dir="rtl"><meta charset="utf-8">
  <title>GRE Manager Web</title>
  <body style="font-family:system-ui;background:#0b1020;color:#e6edf7;padding:2rem">
  <h1>وب پنل ساخته نشده است</h1>
  <p>ابتدا <code>npm run build</code> را در پوشه web اجرا کنید یا نصب‌کننده را با <code>--with-web</code> اجرا کنید.</p>
  </body></html>`;
}

export function actorOf(req: FastifyRequest): string {
  return req.session?.username ?? "anonymous";
}

export function clientIp(req: FastifyRequest): string {
  return req.ip;
}

export async function recordDenied(req: FastifyRequest, reply: FastifyReply, action: string, target?: string) {
  await audit({
    actor: actorOf(req),
    ip: req.ip,
    method: req.method,
    path: req.raw.url ?? "",
    action,
    ...(target ? { target } : {}),
    result: reply.statusCode < 400 ? "ok" : "denied",
    status: reply.statusCode,
    request_id: req.id,
  });
}

export { loginLimiter, paths };

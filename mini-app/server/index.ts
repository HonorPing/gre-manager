import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { randomBytes, randomUUID } from "node:crypto";
import { extname, join, normalize, resolve } from "node:path";
import { FileStore } from "./store.js";
import { adminToken, verifyAdminToken, verifyInitData } from "./telegram.js";
import type { Order, Product, Service, Store, Transaction, User } from "./types.js";

const PORT = Number(process.env.HP_PORT ?? 8790);
const HOST = process.env.HP_HOST ?? "127.0.0.1";
const DATA_DIR = resolve(process.env.HP_DATA_DIR ?? "data");
const CLIENT_DIR = resolve(process.env.HP_CLIENT_DIR ?? "dist/client");
const BOT_TOKEN = process.env.HP_BOT_TOKEN ?? "";
const ADMIN_PASSWORD = process.env.HP_ADMIN_PASSWORD ?? "";
const ADMIN_SECRET = process.env.HP_ADMIN_SECRET ?? randomBytes(24).toString("hex");
const DEV_AUTH = process.env.HP_DEV_AUTH === "1";

const store = new FileStore(DATA_DIR);
const faNum = new Intl.NumberFormat("fa-IR", { maximumFractionDigits: 1 });
const now = () => new Date().toISOString();
const id = (prefix: string) => `${prefix}_${randomUUID().slice(0, 8)}`;

type Ctx = { req: IncomingMessage; res: ServerResponse; url: URL; body: unknown };
type Route = {
  method: "GET" | "POST" | "PATCH" | "DELETE";
  path: RegExp;
  auth: "app" | "admin" | "public";
  handler: (ctx: Ctx, params: string[]) => Promise<unknown> | unknown;
};

class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

const routes: Route[] = [];
const route = (method: Route["method"], path: string, auth: Route["auth"], handler: Route["handler"]) => {
  const pattern = new RegExp(`^${path.replace(/:[a-zA-Z]+/g, "([^/]+)")}$`);
  routes.push({ method, path: pattern, auth, handler });
};

function requireUser(ctx: Ctx): User {
  const user = (ctx.req as IncomingMessage & { hpUser?: User }).hpUser;
  if (!user) throw new HttpError(401, "ورود لازم است");
  return user;
}

function priceFor(product: Product, volumeGb: number, days: number): number {
  const base = product.price_per_gb * volumeGb;
  const dayFactor = days / product.default_days;
  return Math.round((base * dayFactor) / 1000) * 1000;
}

function activeServices(store: Store, userId: number): Service[] {
  return store.services
    .filter((s) => s.user_id === userId)
    .sort((a, b) => b.expires_at.localeCompare(a.expires_at));
}

function balance(store: Store, userId: number): number {
  const rows = store.transactions.filter((t) => t.user_id === userId);
  return rows.length ? rows[rows.length - 1].balance_after : 0;
}

// ---------- app API ----------

route("GET", "/api/me", "app", ({ req }) => {
  const user = (req as IncomingMessage & { hpUser?: User }).hpUser!;
  return store.read((s) => ({ user, wallet: { balance: balance(s, user.id), currency: s.settings.currency } }));
});

route("GET", "/api/catalog", "app", () =>
  store.read((s) => ({
    products: s.products.filter((p) => p.active),
    announcements: s.settings.announcements,
  })),
);

route("GET", "/api/services", "app", ({ req }) => {
  const user = requireUser({ req } as Ctx);
  return store.read((s) => ({
    services: activeServices(s, user.id).map((svc) => ({
      ...svc,
      product: s.products.find((p) => p.id === svc.product_id) ?? null,
    })),
  }));
});

route("GET", "/api/services/:sid", "app", ({ req }, [sid]) => {
  const user = requireUser({ req } as Ctx);
  return store.read((s) => {
    const svc = s.services.find((x) => x.id === sid && x.user_id === user.id);
    if (!svc) throw new HttpError(404, "سرویس پیدا نشد");
    return { service: svc, product: s.products.find((p) => p.id === svc.product_id) ?? null };
  });
});

route("GET", "/api/wallet", "app", ({ req }) => {
  const user = requireUser({ req } as Ctx);
  return store.read((s) => ({
    balance: balance(s, user.id),
    currency: s.settings.currency,
    topup: { card_number: s.settings.card_number, card_holder: s.settings.card_holder, support: s.settings.support_username },
    transactions: s.transactions.filter((t) => t.user_id === user.id).slice(-20).reverse(),
  }));
});

route("GET", "/api/transactions", "app", ({ req }) => {
  const user = requireUser({ req } as Ctx);
  return store.read((s) => ({
    transactions: s.transactions.filter((t) => t.user_id === user.id).reverse(),
  }));
});

route("POST", "/api/orders", "app", ({ req, body }) => {
  const user = requireUser({ req } as Ctx);
  const input = body as { product_id?: string; volume_gb?: number; days?: number } | null;
  return store.update((s) => {
    const product = s.products.find((p) => p.id === input?.product_id && p.active);
    if (!product) throw new HttpError(400, "بسته انتخاب‌شده موجود نیست");
    const volume = Number(input?.volume_gb ?? product.default_gb);
    const days = Number(input?.days ?? product.default_days);
    if (!Number.isFinite(volume) || volume < product.min_gb || volume > product.max_gb)
      throw new HttpError(400, `حجم باید بین ${product.min_gb} و ${product.max_gb} گیگ باشد`);
    if (!product.days_options.includes(days)) throw new HttpError(400, "مدت انتخاب‌شده معتبر نیست");
    const amount = priceFor(product, volume, days);
    const order: Order = {
      id: id("ord"),
      user_id: user.id,
      product_id: product.id,
      volume_gb: volume,
      days,
      amount,
      discount: 0,
      total: amount,
      status: "pending",
      method: null,
      created_at: now(),
      paid_at: null,
      service_id: null,
    };
    s.orders.push(order);
    return {
      order,
      wallet: { balance: balance(s, user.id), enough: balance(s, user.id) >= amount },
      card: { number: s.settings.card_number, holder: s.settings.card_holder },
    };
  });
});

route("POST", "/api/orders/:oid/pay", "app", ({ req, body }, [oid]) => {
  const user = requireUser({ req } as Ctx);
  const method = (body as { method?: string } | null)?.method;
  if (method !== "wallet" && method !== "card") throw new HttpError(400, "روش پرداخت نامعتبر است");
  return store.update((s) => {
    const order = s.orders.find((o) => o.id === oid && o.user_id === user.id);
    if (!order) throw new HttpError(404, "سفارش پیدا نشد");
    if (order.status !== "pending") throw new HttpError(409, "این سفارش قبلاً نهایی شده است");

    if (method === "card") {
      order.method = "card";
      return { order, service: null, pending: true, card: { number: s.settings.card_number, holder: s.settings.card_holder } };
    }

    const current = balance(s, user.id);
    if (current < order.total) throw new HttpError(402, "موجودی کیف پول کافی نیست");
    const after = current - order.total;
    const tx: Transaction = {
      id: id("tx"),
      user_id: user.id,
      kind: "purchase",
      amount: -order.total,
      balance_after: after,
      note: `خرید ${faNum.format(order.volume_gb)} گیگ / ${faNum.format(order.days)} روز`,
      order_id: order.id,
      created_at: now(),
    };
    s.transactions.push(tx);
    order.method = "wallet";
    order.status = "paid";
    order.paid_at = now();
    const product = s.products.find((p) => p.id === order.product_id);
    const service: Service = {
      id: id("svc"),
      user_id: user.id,
      product_id: order.product_id,
      name: product?.name ?? "سرویس",
      volume_gb: order.volume_gb,
      used_gb: 0,
      starts_at: now(),
      expires_at: new Date(Date.now() + order.days * 86_400_000).toISOString(),
      status: "active",
      config_link: null,
      server: null,
    };
    s.services.push(service);
    order.service_id = service.id;
    return { order, service, pending: false, balance: after };
  });
});

route("POST", "/api/tickets", "app", ({ req, body }) => {
  const user = requireUser({ req } as Ctx);
  const input = body as { subject?: string; message?: string } | null;
  const subject = (input?.subject ?? "").trim();
  const message = (input?.message ?? "").trim();
  if (subject.length < 3 || subject.length > 120) throw new HttpError(400, "موضوع باید بین ۳ تا ۱۲۰ نویسه باشد");
  if (message.length < 5 || message.length > 2000) throw new HttpError(400, "متن پیام باید بین ۵ تا ۲۰۰۰ نویسه باشد");
  return store.update((s) => {
    const ticket = {
      id: id("tk"),
      user_id: user.id,
      subject,
      message,
      status: "open" as const,
      answer: null,
      created_at: now(),
    };
    s.tickets.push(ticket);
    return { ticket };
  });
});

route("GET", "/api/tickets", "app", ({ req }) => {
  const user = requireUser({ req } as Ctx);
  return store.read((s) => ({ tickets: s.tickets.filter((t) => t.user_id === user.id).reverse() }));
});

route("PATCH", "/api/me", "app", ({ req, body }) => {
  const user = requireUser({ req } as Ctx);
  const input = body as { locale?: string; notifications?: boolean } | null;
  return store.update((s) => {
    const row = s.users.find((u) => u.id === user.id)!;
    if (input?.locale === "fa" || input?.locale === "en") row.locale = input.locale;
    if (typeof input?.notifications === "boolean") row.notifications = input.notifications;
    return { user: row };
  });
});

route("GET", "/api/settings", "public", () =>
  store.read((s) => ({
    brand_name: s.settings.brand_name,
    support_username: s.settings.support_username,
    announcements: s.settings.announcements,
  })),
);

// ---------- admin API ----------

route("POST", "/api/admin/login", "public", ({ body }) => {
  if (!ADMIN_PASSWORD) throw new HttpError(503, "HP_ADMIN_PASSWORD تنظیم نشده است");
  const password = (body as { password?: string } | null)?.password ?? "";
  if (password !== ADMIN_PASSWORD) throw new HttpError(401, "رمز نادرست است");
  return { token: adminToken(ADMIN_PASSWORD, ADMIN_SECRET) };
});

route("GET", "/api/admin/stats", "admin", () =>
  store.read((s) => ({
    users: s.users.length,
    services: s.services.filter((x) => x.status === "active").length,
    orders_paid: s.orders.filter((o) => o.status === "paid").length,
    revenue: s.transactions.filter((t) => t.kind === "purchase").reduce((sum, t) => sum + Math.abs(t.amount), 0),
    tickets_open: s.tickets.filter((t) => t.status === "open").length,
    currency: s.settings.currency,
  })),
);

route("GET", "/api/admin/products", "admin", () => store.read((s) => ({ products: s.products })));

route("POST", "/api/admin/products", "admin", ({ body }) =>
  store.update((s) => {
    const input = body as Partial<Product> | null;
    if (!input?.name || !input.name.trim()) throw new HttpError(400, "نام بسته لازم است");
    const product: Product = {
      id: id("p"),
      name: input.name.trim(),
      description: input.description ?? "",
      price_per_gb: Number(input.price_per_gb ?? 0),
      min_gb: Number(input.min_gb ?? 1),
      max_gb: Number(input.max_gb ?? 100),
      default_gb: Number(input.default_gb ?? 30),
      days_options: input.days_options?.length ? input.days_options : [30],
      default_days: Number(input.default_days ?? 30),
      active: input.active ?? true,
      tag: input.tag ?? null,
    };
    s.products.push(product);
    return { product };
  }),
);

route("PATCH", "/api/admin/products/:pid", "admin", ({ body }, [pid]) =>
  store.update((s) => {
    const p = s.products.find((x) => x.id === pid);
    if (!p) throw new HttpError(404, "بسته پیدا نشد");
    const input = body as Partial<Product> | null;
    Object.assign(p, {
      name: input?.name?.trim() || p.name,
      description: input?.description ?? p.description,
      price_per_gb: input?.price_per_gb != null ? Number(input.price_per_gb) : p.price_per_gb,
      min_gb: input?.min_gb != null ? Number(input.min_gb) : p.min_gb,
      max_gb: input?.max_gb != null ? Number(input.max_gb) : p.max_gb,
      default_gb: input?.default_gb != null ? Number(input.default_gb) : p.default_gb,
      days_options: input?.days_options?.length ? input.days_options : p.days_options,
      default_days: input?.default_days != null ? Number(input.default_days) : p.default_days,
      active: input?.active ?? p.active,
      tag: input?.tag === undefined ? p.tag : input.tag,
    });
    return { product: p };
  }),
);

route("DELETE", "/api/admin/products/:pid", "admin", (_, [pid]) =>
  store.update((s) => {
    const idx = s.products.findIndex((x) => x.id === pid);
    if (idx < 0) throw new HttpError(404, "بسته پیدا نشد");
    s.products.splice(idx, 1);
    return { deleted: pid };
  }),
);

route("GET", "/api/admin/orders", "admin", () => store.read((s) => ({ orders: [...s.orders].reverse() })));

route("GET", "/api/admin/users", "admin", () =>
  store.read((s) => ({
    users: s.users.map((u) => ({
      ...u,
      balance: balance(s, u.id),
      services: s.services.filter((x) => x.user_id === u.id && x.status === "active").length,
    })),
  })),
);

route("POST", "/api/admin/users/:uid/credit", "admin", ({ body }, [uid]) =>
  store.update((s) => {
    const userId = Number(uid);
    const user = s.users.find((u) => u.id === userId);
    if (!user) throw new HttpError(404, "کاربر پیدا نشد");
    const amount = Number((body as { amount?: number } | null)?.amount ?? 0);
    const note = ((body as { note?: string } | null)?.note ?? "افزایش موجودی توسط پشتیبانی").trim();
    if (!Number.isFinite(amount) || amount === 0) throw new HttpError(400, "مبلغ معتبر نیست");
    const tx: Transaction = {
      id: id("tx"),
      user_id: userId,
      kind: amount > 0 ? "topup" : "refund",
      amount,
      balance_after: balance(s, userId) + amount,
      note,
      order_id: null,
      created_at: now(),
    };
    s.transactions.push(tx);
    return { transaction: tx, balance: tx.balance_after };
  }),
);

route("GET", "/api/admin/tickets", "admin", () => store.read((s) => ({ tickets: [...s.tickets].reverse() })));

route("PATCH", "/api/admin/tickets/:tid", "admin", ({ body }, [tid]) =>
  store.update((s) => {
    const t = s.tickets.find((x) => x.id === tid);
    if (!t) throw new HttpError(404, "تیکت پیدا نشد");
    const input = body as { answer?: string; status?: "open" | "answered" | "closed" } | null;
    if (typeof input?.answer === "string") t.answer = input.answer.trim();
    if (input?.status) t.status = input.status;
    else if (t.answer) t.status = "answered";
    return { ticket: t };
  }),
);

route("GET", "/api/admin/settings", "admin", () => store.read((s) => ({ settings: s.settings })));

route("PATCH", "/api/admin/settings", "admin", ({ body }) =>
  store.update((s) => {
    const input = body as Partial<Store["settings"]> | null;
    Object.assign(s.settings, input ?? {});
    return { settings: s.settings };
  }),
);

// ---------- http plumbing ----------

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".woff2": "font/woff2",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json",
};

function send(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  res.end(body);
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > 256 * 1024) throw new HttpError(413, "بدنه درخواست بزرگ است");
    chunks.push(chunk as Buffer);
  }
  if (!chunks.length) return null;
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "بدنه JSON نامعتبر است");
  }
}

async function resolveUser(req: IncomingMessage): Promise<User | null> {
  const initData = req.headers["x-telegram-init-data"];
  if (typeof initData === "string" && initData && BOT_TOKEN) {
    const tg = verifyInitData(initData, BOT_TOKEN);
    if (!tg) return null;
    return store.update((s) => {
      let user = s.users.find((u) => u.id === tg.id);
      if (!user) {
        user = {
          id: tg.id,
          first_name: tg.first_name,
          last_name: tg.last_name ?? null,
          username: tg.username ?? null,
          locale: tg.language_code === "fa" ? "fa" : "en",
          joined_at: now(),
          notifications: true,
        };
        s.users.push(user);
      }
      return user;
    });
  }
  if (DEV_AUTH) {
    const devId = Number(req.headers["x-dev-user"] ?? 0);
    if (!devId) return null;
    return store.update((s) => {
      let user = s.users.find((u) => u.id === devId);
      if (!user) {
        user = {
          id: devId,
          first_name: "Dev",
          last_name: null,
          username: "dev",
          locale: "fa",
          joined_at: now(),
          notifications: true,
        };
        s.users.push(user);
      }
      return user;
    });
  }
  return null;
}

async function serveStatic(res: ServerResponse, url: URL): Promise<void> {
  const rel = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, "");
  let file = join(CLIENT_DIR, rel);
  try {
    const info = await stat(file);
    if (info.isDirectory()) file = join(file, "index.html");
  } catch {
    file = join(CLIENT_DIR, rel.startsWith("admin") ? "admin.html" : "index.html");
  }
  try {
    const data = await readFile(file);
    res.writeHead(200, {
      "content-type": MIME[extname(file)] ?? "application/octet-stream",
      "cache-control": extname(file) === ".html" ? "no-store" : "public, max-age=3600",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
    });
    res.end(data);
  } catch {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("not found");
  }
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
  try {
    if (!url.pathname.startsWith("/api/")) {
      await serveStatic(res, url);
      return;
    }
    const match = routes.find(
      (r) => r.method === req.method && r.path.exec(url.pathname),
    );
    if (!match) throw new HttpError(404, "مسیر پیدا نشد");
    const params = match.path.exec(url.pathname)!.slice(1);

    if (match.auth === "admin") {
      const header = req.headers.authorization ?? "";
      const token = header.startsWith("Bearer ") ? header.slice(7) : "";
      if (!verifyAdminToken(token, ADMIN_PASSWORD, ADMIN_SECRET)) throw new HttpError(401, "توکن مدیر نامعتبر است");
    }
    if (match.auth === "app") {
      const user = await resolveUser(req);
      if (!user) throw new HttpError(401, "احراز هویت تلگرام نامعتبر است");
      (req as IncomingMessage & { hpUser?: User }).hpUser = user;
    }

    const body = req.method === "GET" ? null : await readBody(req);
    const result = await match.handler({ req, res, url, body }, params);
    send(res, 200, { data: result });
  } catch (err) {
    const status = err instanceof HttpError ? err.status : 500;
    const message = err instanceof HttpError ? err.message : "خطای داخلی سرور";
    if (!(err instanceof HttpError)) console.error(err);
    send(res, status, { error: message });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`honorping mini app on http://${HOST}:${PORT}`);
});

export { server };

import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PORT = 18790 + Math.floor(Math.random() * 200);
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_DIR = mkdtempSync(join(tmpdir(), "hp-test-"));
const ADMIN_PASSWORD = "test-admin-pass";
let child: ChildProcess;

async function waitForServer(): Promise<void> {
  for (let i = 0; i < 80; i += 1) {
    try {
      const res = await fetch(`${BASE}/api/settings`);
      if (res.ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("server did not start");
}

async function call<T>(
  path: string,
  opts?: { method?: string; body?: unknown; token?: string; devUser?: number },
): Promise<{ status: number; data: T; error?: string }> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (opts?.token) headers.authorization = `Bearer ${opts.token}`;
  if (opts?.devUser) headers["x-dev-user"] = String(opts.devUser);
  const res = await fetch(`${BASE}${path}`, {
    method: opts?.method ?? "GET",
    headers,
    body: opts?.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const payload = await res.json();
  return { status: res.status, data: payload?.data as T, error: payload?.error };
}

before(async () => {
  child = spawn(process.execPath, [join(process.cwd(), "node_modules/tsx/dist/cli.mjs"), "server/index.ts"], {
    env: {
      ...process.env,
      HP_PORT: String(PORT),
      HP_HOST: "127.0.0.1",
      HP_DATA_DIR: DATA_DIR,
      HP_DEV_AUTH: "1",
      HP_ADMIN_PASSWORD: ADMIN_PASSWORD,
      HP_ADMIN_SECRET: "test-secret",
      HP_CLIENT_DIR: join(DATA_DIR, "client"),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stderr?.on("data", (chunk) => process.stderr.write(chunk));
  await waitForServer();
});

after(() => {
  child?.kill("SIGTERM");
  rmSync(DATA_DIR, { recursive: true, force: true });
});

test("بدون هویت، API کاربر رد می‌شود", async () => {
  const res = await call("/api/me");
  assert.equal(res.status, 401);
});

test("کاتالوگ فقط بسته‌های فعال را برمی‌گرداند", async () => {
  const res = await call<{ products: { id: string; active: boolean }[] }>("/api/catalog", { devUser: 101 });
  assert.equal(res.status, 200);
  assert.ok(res.data.products.length >= 2);
  assert.ok(res.data.products.every((p) => p.active));
});

test("ساخت سفارش مبلغ را از قیمت هر گیگ و مدت حساب می‌کند", async () => {
  const res = await call<{ order: { total: number; status: string } }>("/api/orders", {
    method: "POST",
    devUser: 101,
    body: { product_id: "p-volume-30", volume_gb: 30, days: 30 },
  });
  assert.equal(res.status, 200);
  assert.equal(res.data.order.total, 135000);
  assert.equal(res.data.order.status, "pending");
});

test("حجم بیرون از بازه بسته رد می‌شود", async () => {
  const res = await call("/api/orders", {
    method: "POST",
    devUser: 101,
    body: { product_id: "p-volume-30", volume_gb: 500, days: 30 },
  });
  assert.equal(res.status, 400);
});

test("پرداخت از کیف پول بدون موجودی انجام نمی‌شود", async () => {
  const created = await call<{ order: { id: string } }>("/api/orders", {
    method: "POST",
    devUser: 101,
    body: { product_id: "p-volume-30", volume_gb: 30, days: 30 },
  });
  const paid = await call(`/api/orders/${created.data.order.id}/pay`, {
    method: "POST",
    devUser: 101,
    body: { method: "wallet" },
  });
  assert.equal(paid.status, 402);
});

test("ورود مدیر: رمز غلط رد، رمز درست توکن می‌دهد", async () => {
  const bad = await call("/api/admin/login", { method: "POST", body: { password: "nope" } });
  assert.equal(bad.status, 401);
  const ok = await call<{ token: string }>("/api/admin/login", { method: "POST", body: { password: ADMIN_PASSWORD } });
  assert.equal(ok.status, 200);
  assert.ok(ok.data.token.includes("."));
});

test("افزایش موجودی توسط مدیر، سپس پرداخت کیف پول سرویس می‌سازد", async () => {
  const login = await call<{ token: string }>("/api/admin/login", { method: "POST", body: { password: ADMIN_PASSWORD } });
  const token = login.data.token;

  const credit = await call<{ balance: number }>("/api/admin/users/101/credit", {
    method: "POST",
    token,
    body: { amount: 200000, note: "شارژ تست" },
  });
  assert.equal(credit.status, 200);
  assert.equal(credit.data.balance, 200000);

  const created = await call<{ order: { id: string } }>("/api/orders", {
    method: "POST",
    devUser: 101,
    body: { product_id: "p-volume-30", volume_gb: 30, days: 30 },
  });
  const paid = await call<{ service: { id: string; status: string } | null; balance: number }>(
    `/api/orders/${created.data.order.id}/pay`,
    { method: "POST", devUser: 101, body: { method: "wallet" } },
  );
  assert.equal(paid.status, 200);
  assert.equal(paid.data.service?.status, "active");
  assert.equal(paid.data.balance, 65000);

  const wallet = await call<{ balance: number; transactions: { kind: string; balance_after: number }[] }>("/api/wallet", { devUser: 101 });
  assert.equal(wallet.data.balance, 65000);
  assert.equal(wallet.data.transactions[0].kind, "purchase");

  const services = await call<{ services: { status: string }[] }>("/api/services", { devUser: 101 });
  assert.equal(services.data.services.filter((s) => s.status === "active").length, 1);
});

test("کارت به کارت سفارش را در انتظار نگه می‌دارد و سرویس نمی‌سازد", async () => {
  const login = await call<{ token: string }>("/api/admin/login", { method: "POST", body: { password: ADMIN_PASSWORD } });
  await call("/api/admin/settings", { method: "PATCH", token: login.data.token, body: { card_number: "6037-1234", card_holder: "تست" } });

  const created = await call<{ order: { id: string } }>("/api/orders", {
    method: "POST",
    devUser: 101,
    body: { product_id: "p-volume-30", volume_gb: 10, days: 30 },
  });
  const paid = await call<{ pending: boolean; service: null }>(`/api/orders/${created.data.order.id}/pay`, {
    method: "POST",
    devUser: 101,
    body: { method: "card" },
  });
  assert.equal(paid.status, 200);
  assert.equal(paid.data.pending, true);
  assert.equal(paid.data.service, null);
});

test("تیکت کوتاه رد می‌شود و تیکت درست ثبت می‌شود", async () => {
  const bad = await call("/api/tickets", { method: "POST", devUser: 101, body: { subject: "ک", message: "کم" } });
  assert.equal(bad.status, 400);
  const ok = await call<{ ticket: { status: string } }>("/api/tickets", {
    method: "POST",
    devUser: 101,
    body: { subject: "مشکل اتصال", message: "لینک کانفیگ باز نمی‌شود" },
  });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.ticket.status, "open");
});

test("توکن مدیر جعلی رد می‌شود", async () => {
  const res = await call("/api/admin/stats", { token: "123.forged" });
  assert.equal(res.status, 401);
});

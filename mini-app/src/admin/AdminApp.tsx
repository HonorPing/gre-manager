import { useCallback, useEffect, useState, type ReactNode } from "react";

const TOKEN_KEY = "hp.admin.token";

/**
 * The API contract for admin calls: a missing, expired or insufficient token is
 * answered with a client-auth status. Anything else (network, validation, server
 * error) keeps the session and is reported to the operator instead.
 */
const AUTH_FAILURE_STATUS = new Set([401, 403]);

function isAuthFailure(err: ApiError): boolean {
  return AUTH_FAILURE_STATUS.has(err.status);
}

type ApiError = { status: number; message: string };

async function call<T>(path: string, init?: { method?: string; body?: unknown; token?: string | null }): Promise<T> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (init?.token) headers.authorization = `Bearer ${init.token}`;
  const res = await fetch(path, {
    method: init?.method ?? "GET",
    headers,
    body: init?.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const text = await res.text();
  const payload = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const err: ApiError = { status: res.status, message: payload?.error ?? `خطای ${res.status}` };
    throw err;
  }
  return payload.data as T;
}

type Product = {
  id: string;
  name: string;
  description: string;
  price_per_gb: number;
  min_gb: number;
  max_gb: number;
  default_gb: number;
  days_options: number[];
  default_days: number;
  active: boolean;
  tag: string | null;
};

type Stats = { users: number; services: number; orders_paid: number; revenue: number; tickets_open: number; currency: string };
type Order = { id: string; user_id: number; product_id: string; volume_gb: number; days: number; total: number; status: string; method: string | null; created_at: string };
type AdminUser = { id: number; first_name: string; username: string | null; joined_at: string; notifications: boolean; balance: number; services: number };
type Ticket = { id: string; user_id: number; subject: string; message: string; status: string; answer: string | null; created_at: string };
type Settings = {
  brand_name: string;
  support_username: string;
  currency: string;
  card_number: string;
  card_holder: string;
  announcements: string[];
};

const money = (n: number, currency = "تومان") => `${new Intl.NumberFormat("fa-IR").format(Math.round(n))} ${currency}`;
const faInt = new Intl.NumberFormat("fa-IR");

export function AdminApp() {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem(TOKEN_KEY));
  const [tab, setTab] = useState<"stats" | "products" | "orders" | "users" | "tickets" | "settings">("stats");
  const [error, setError] = useState<string | null>(null);

  const logout = useCallback(() => {
    localStorage.removeItem(TOKEN_KEY);
    setToken(null);
  }, []);

  useEffect(() => {
    if (!token) return;
    call<Stats>("/api/admin/stats", { token })
      .then(() => setError(null))
      .catch((err: ApiError) => {
        if (isAuthFailure(err)) logout();
        else setError(err.message);
      });
  }, [token, logout]);

  if (!token) {
    return <Login onLogin={(next) => { localStorage.setItem(TOKEN_KEY, next); setToken(next); }} />;
  }

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-20 border-b border-white/[0.06] bg-void-950/85 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3">
          <div>
            <p className="text-[11px] text-ink-500">HonorPing</p>
            <h1 className="text-[15px] font-semibold text-ink-100">پنل مدیریت مینی‌اپ</h1>
          </div>
          <button type="button" onClick={logout} className="press rounded-2xl border border-white/10 px-3 py-2 text-[12px] text-ink-300">
            خروج
          </button>
        </div>
        <nav className="mx-auto flex max-w-5xl gap-1 overflow-x-auto px-3 pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {(
            [
              ["stats", "نمای کلی"],
              ["products", "بسته‌ها"],
              ["orders", "سفارش‌ها"],
              ["users", "کاربران"],
              ["tickets", "تیکت‌ها"],
              ["settings", "تنظیمات"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              className={`press shrink-0 rounded-xl px-3 py-1.5 text-[12px] ${
                tab === key ? "bg-accent-500/15 text-accent-200" : "text-ink-500 hover:text-ink-300"
              }`}
            >
              {label}
            </button>
          ))}
        </nav>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-5">
        {error ? <p className="mb-3 rounded-2xl border border-danger-400/25 bg-danger-400/10 px-3 py-2 text-[12px] text-danger-400">{error}</p> : null}
        {tab === "stats" ? <StatsPanel token={token} onError={setError} /> : null}
        {tab === "products" ? <ProductsPanel token={token} onError={setError} /> : null}
        {tab === "orders" ? <OrdersPanel token={token} onError={setError} /> : null}
        {tab === "users" ? <UsersPanel token={token} onError={setError} /> : null}
        {tab === "tickets" ? <TicketsPanel token={token} onError={setError} /> : null}
        {tab === "settings" ? <SettingsPanel token={token} onError={setError} /> : null}
      </main>
    </div>
  );
}

function Login({ onLogin }: { onLogin: (token: string) => void }) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <form
        className="w-full max-w-sm rounded-xl2 border border-white/[0.07] bg-void-900/80 p-5 shadow-card"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            const data = await call<{ token: string }>("/api/admin/login", { method: "POST", body: { password } });
            onLogin(data.token);
          } catch (err) {
            setError((err as ApiError).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <h1 className="text-[16px] font-semibold text-ink-100">ورود مدیریت</h1>
        <p className="mt-1 text-[11px] text-ink-500">رمز از متغیر HP_ADMIN_PASSWORD خوانده می‌شود.</p>
        <label className="mt-4 flex flex-col gap-1.5">
          <span className="text-xs text-ink-300">رمز</span>
          <input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="h-11 w-full rounded-2xl border border-white/10 bg-void-850 px-3.5 text-sm text-ink-100 focus:border-accent-500/40 focus:outline-none"
          />
        </label>
        {error ? <p className="mt-2 text-[12px] text-danger-400">{error}</p> : null}
        <button
          type="submit"
          disabled={busy || !password}
          className="press mt-4 h-11 w-full rounded-2xl bg-accent-500 text-[14px] font-medium text-void-950 disabled:opacity-45"
        >
          {busy ? "..." : "ورود"}
        </button>
      </form>
    </div>
  );
}

function Panel({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <h2 className="text-[13px] text-ink-300">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

function StatsPanel({ token, onError }: { token: string; onError: (m: string | null) => void }) {
  const [stats, setStats] = useState<Stats | null>(null);
  useEffect(() => {
    call<Stats>("/api/admin/stats", { token }).then(setStats).catch((e: ApiError) => onError(e.message));
  }, [token, onError]);
  if (!stats) return <p className="text-[12px] text-ink-500">در حال بارگذاری…</p>;
  const cards: [string, string][] = [
    ["کاربران", String(stats.users)],
    ["سرویس فعال", String(stats.services)],
    ["سفارش پرداخت‌شده", String(stats.orders_paid)],
    ["درآمد", money(stats.revenue, stats.currency)],
    ["تیکت باز", String(stats.tickets_open)],
  ];
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {cards.map(([label, value]) => (
        <div key={label} className="rounded-xl2 border border-white/[0.07] bg-void-900/80 p-4">
          <p className="text-[11px] text-ink-500">{label}</p>
          <p className="num mt-1 text-[20px] font-semibold text-ink-100">{value}</p>
        </div>
      ))}
    </div>
  );
}

function ProductsPanel({ token, onError }: { token: string; onError: (m: string | null) => void }) {
  const [products, setProducts] = useState<Product[]>([]);
  const [edit, setEdit] = useState<Partial<Product> | null>(null);
  const load = useCallback(() => {
    call<{ products: Product[] }>("/api/admin/products", { token }).then((d) => setProducts(d.products)).catch((e: ApiError) => onError(e.message));
  }, [token, onError]);
  useEffect(load, [load]);

  async function save() {
    if (!edit) return;
    onError(null);
    try {
      if (edit.id) await call(`/api/admin/products/${edit.id}`, { method: "PATCH", token, body: edit });
      else await call("/api/admin/products", { method: "POST", token, body: edit });
      setEdit(null);
      load();
    } catch (err) {
      onError((err as ApiError).message);
    }
  }

  return (
    <Panel
      title="بسته‌ها"
      action={
        <button type="button" onClick={() => setEdit({ days_options: [30], active: true, min_gb: 10, max_gb: 100, default_gb: 30, default_days: 30, price_per_gb: 4000 })} className="press rounded-xl bg-accent-500/15 px-3 py-1.5 text-[12px] text-accent-200">
          بسته جدید
        </button>
      }
    >
      {edit ? (
        <div className="rounded-xl2 border border-accent-500/25 bg-accent-500/[0.05] p-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Input label="نام" value={edit.name ?? ""} onChange={(v) => setEdit({ ...edit, name: v })} />
            <Input label="برچسب" value={edit.tag ?? ""} onChange={(v) => setEdit({ ...edit, tag: v || null })} />
            <Input label="توضیح" value={edit.description ?? ""} onChange={(v) => setEdit({ ...edit, description: v })} />
            <Input label="قیمت هر گیگ" value={String(edit.price_per_gb ?? "")} onChange={(v) => setEdit({ ...edit, price_per_gb: Number(v) })} type="number" />
            <Input label="حداقل گیگ" value={String(edit.min_gb ?? "")} onChange={(v) => setEdit({ ...edit, min_gb: Number(v) })} type="number" />
            <Input label="حداکثر گیگ" value={String(edit.max_gb ?? "")} onChange={(v) => setEdit({ ...edit, max_gb: Number(v) })} type="number" />
            <Input label="گیگ پیش‌فرض" value={String(edit.default_gb ?? "")} onChange={(v) => setEdit({ ...edit, default_gb: Number(v) })} type="number" />
            <Input label="روز پیش‌فرض" value={String(edit.default_days ?? "")} onChange={(v) => setEdit({ ...edit, default_days: Number(v) })} type="number" />
            <Input label="گزینه‌های روز (با کاما)" value={(edit.days_options ?? []).join(",")} onChange={(v) => setEdit({ ...edit, days_options: v.split(",").map((x) => Number(x.trim())).filter((x) => Number.isFinite(x) && x > 0) })} />
            <label className="flex items-center gap-2 text-[12px] text-ink-300">
              <input type="checkbox" checked={edit.active ?? true} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} />
              فعال برای فروش
            </label>
          </div>
          <div className="mt-3 flex gap-2">
            <button type="button" onClick={() => void save()} className="press h-9 rounded-xl bg-accent-500 px-4 text-[12px] font-medium text-void-950">
              ذخیره
            </button>
            <button type="button" onClick={() => setEdit(null)} className="press h-9 rounded-xl border border-white/10 px-4 text-[12px] text-ink-300">
              انصراف
            </button>
          </div>
        </div>
      ) : null}

      <div className="overflow-hidden rounded-xl2 border border-white/[0.07]">
        {products.map((p, i) => (
          <div key={p.id} className={`flex flex-wrap items-center justify-between gap-2 px-4 py-3 ${i ? "border-t border-white/[0.06]" : ""}`}>
            <div className="min-w-0">
              <p className="text-[13px] text-ink-100">
                {p.name} {p.active ? "" : <span className="text-[11px] text-ink-700">(غیرفعال)</span>}
              </p>
              <p className="num mt-0.5 text-[11px] text-ink-500">
                هر گیگ {money(p.price_per_gb)} · {faInt.format(p.min_gb)}–{faInt.format(p.max_gb)} گیگ · {p.days_options.map((d) => faInt.format(d)).join(" / ")} روز
              </p>
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={() => setEdit(p)} className="press rounded-xl border border-white/10 px-3 py-1.5 text-[11px] text-ink-300">
                ویرایش
              </button>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await call(`/api/admin/products/${p.id}`, { method: "DELETE", token });
                    load();
                  } catch (err) {
                    onError((err as ApiError).message);
                  }
                }}
                className="press rounded-xl border border-danger-400/30 px-3 py-1.5 text-[11px] text-danger-400"
              >
                حذف
              </button>
            </div>
          </div>
        ))}
        {!products.length ? <p className="px-4 py-6 text-center text-[12px] text-ink-500">بسته‌ای ثبت نشده است.</p> : null}
      </div>
    </Panel>
  );
}

function OrdersPanel({ token, onError }: { token: string; onError: (m: string | null) => void }) {
  const [orders, setOrders] = useState<Order[]>([]);
  useEffect(() => {
    call<{ orders: Order[] }>("/api/admin/orders", { token }).then((d) => setOrders(d.orders)).catch((e: ApiError) => onError(e.message));
  }, [token, onError]);
  return (
    <Panel title="سفارش‌ها">
      <div className="overflow-x-auto rounded-xl2 border border-white/[0.07]">
        <table className="w-full min-w-[560px] text-[12px]">
          <thead className="bg-white/[0.02] text-ink-500">
            <tr>
              <th className="px-3 py-2 text-start">شناسه</th>
              <th className="px-3 py-2 text-start">کاربر</th>
              <th className="px-3 py-2 text-start">حجم</th>
              <th className="px-3 py-2 text-start">مبلغ</th>
              <th className="px-3 py-2 text-start">وضعیت</th>
            </tr>
          </thead>
          <tbody>
            {orders.map((o) => (
              <tr key={o.id} className="border-t border-white/[0.05]">
                <td className="num px-3 py-2 text-ink-300" dir="ltr">{o.id}</td>
                <td className="num px-3 py-2 text-ink-300">{o.user_id}</td>
                <td className="num px-3 py-2 text-ink-300">{o.volume_gb} گیگ / {o.days} روز</td>
                <td className="num px-3 py-2 text-ink-100">{money(o.total)}</td>
                <td className="px-3 py-2">
                  <span className={o.status === "paid" ? "text-accent-300" : o.status === "pending" ? "text-amberish-400" : "text-ink-500"}>
                    {o.status}
                  </span>
                </td>
              </tr>
            ))}
            {!orders.length ? (
              <tr>
                <td colSpan={5} className="px-3 py-6 text-center text-ink-500">سفارشی ثبت نشده است.</td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

function UsersPanel({ token, onError }: { token: string; onError: (m: string | null) => void }) {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [amount, setAmount] = useState<Record<number, string>>({});
  const load = useCallback(() => {
    call<{ users: AdminUser[] }>("/api/admin/users", { token }).then((d) => setUsers(d.users)).catch((e: ApiError) => onError(e.message));
  }, [token, onError]);
  useEffect(load, [load]);

  return (
    <Panel title="کاربران">
      <div className="overflow-hidden rounded-xl2 border border-white/[0.07]">
        {users.map((u, i) => (
          <div key={u.id} className={`flex flex-wrap items-center justify-between gap-3 px-4 py-3 ${i ? "border-t border-white/[0.06]" : ""}`}>
            <div>
              <p className="text-[13px] text-ink-100">{u.first_name}</p>
              <p className="num mt-0.5 text-[11px] text-ink-500" dir="ltr">{u.username ? `@${u.username}` : `ID ${u.id}`}</p>
            </div>
            <div className="num text-[12px] text-ink-300">
              موجودی {money(u.balance)} · {u.services} سرویس
            </div>
            <div className="flex items-center gap-2">
              <input
                type="number"
                placeholder="مبلغ"
                value={amount[u.id] ?? ""}
                onChange={(e) => setAmount({ ...amount, [u.id]: e.target.value })}
                className="h-9 w-24 rounded-xl border border-white/10 bg-void-850 px-2 text-[12px] text-ink-100"
              />
              <button
                type="button"
                onClick={async () => {
                  try {
                    await call(`/api/admin/users/${u.id}/credit`, { method: "POST", token, body: { amount: Number(amount[u.id] ?? 0) } });
                    setAmount({ ...amount, [u.id]: "" });
                    load();
                  } catch (err) {
                    onError((err as ApiError).message);
                  }
                }}
                className="press h-9 rounded-xl bg-accent-500/15 px-3 text-[11px] text-accent-200"
              >
                افزودن به کیف پول
              </button>
            </div>
          </div>
        ))}
        {!users.length ? <p className="px-4 py-6 text-center text-[12px] text-ink-500">کاربری ثبت نشده است.</p> : null}
      </div>
    </Panel>
  );
}

function TicketsPanel({ token, onError }: { token: string; onError: (m: string | null) => void }) {
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const load = useCallback(() => {
    call<{ tickets: Ticket[] }>("/api/admin/tickets", { token }).then((d) => setTickets(d.tickets)).catch((e: ApiError) => onError(e.message));
  }, [token, onError]);
  useEffect(load, [load]);

  return (
    <Panel title="تیکت‌ها">
      <div className="flex flex-col gap-2">
        {tickets.map((t) => (
          <div key={t.id} className="rounded-xl2 border border-white/[0.07] bg-void-900/80 p-4">
            <div className="flex items-center justify-between gap-3">
              <p className="text-[13px] text-ink-100">{t.subject}</p>
              <span className="text-[11px] text-ink-500">{t.status}</span>
            </div>
            <p className="mt-1 text-[11px] text-ink-500">کاربر {t.user_id}</p>
            <p className="mt-2 text-[12px] leading-6 text-ink-300">{t.message}</p>
            <textarea
              value={draft[t.id] ?? t.answer ?? ""}
              onChange={(e) => setDraft({ ...draft, [t.id]: e.target.value })}
              className="mt-2 h-20 w-full rounded-xl border border-white/10 bg-void-850 p-2 text-[12px] leading-6 text-ink-100"
              placeholder="پاسخ پشتیبانی"
            />
            <button
              type="button"
              onClick={async () => {
                try {
                  await call(`/api/admin/tickets/${t.id}`, { method: "PATCH", token, body: { answer: draft[t.id] ?? t.answer ?? "", status: "answered" } });
                  load();
                } catch (err) {
                  onError((err as ApiError).message);
                }
              }}
              className="press mt-2 h-9 rounded-xl bg-accent-500/15 px-3 text-[11px] text-accent-200"
            >
              ثبت پاسخ
            </button>
          </div>
        ))}
        {!tickets.length ? <p className="text-[12px] text-ink-500">تیکتی ثبت نشده است.</p> : null}
      </div>
    </Panel>
  );
}

function SettingsPanel({ token, onError }: { token: string; onError: (m: string | null) => void }) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    call<{ settings: Settings }>("/api/admin/settings", { token }).then((d) => setSettings(d.settings)).catch((e: ApiError) => onError(e.message));
  }, [token, onError]);

  if (!settings) return <p className="text-[12px] text-ink-500">در حال بارگذاری…</p>;

  return (
    <Panel title="تنظیمات">
      <div className="grid gap-3 rounded-xl2 border border-white/[0.07] bg-void-900/80 p-4 sm:grid-cols-2">
        <Input label="نام برند" value={settings.brand_name} onChange={(v) => setSettings({ ...settings, brand_name: v })} />
        <Input label="یوزرنیم پشتیبانی" value={settings.support_username} onChange={(v) => setSettings({ ...settings, support_username: v })} />
        <Input label="شماره کارت" value={settings.card_number} onChange={(v) => setSettings({ ...settings, card_number: v })} />
        <Input label="نام صاحب کارت" value={settings.card_holder} onChange={(v) => setSettings({ ...settings, card_holder: v })} />
        <Input label="واحد پول" value={settings.currency} onChange={(v) => setSettings({ ...settings, currency: v })} />
        <Input label="اطلاعیه (هر خط یک مورد)" value={settings.announcements.join("\n")} onChange={(v) => setSettings({ ...settings, announcements: v.split("\n").filter(Boolean) })} />
        <div className="sm:col-span-2">
          <button
            type="button"
            disabled={saving}
            onClick={async () => {
              setSaving(true);
              onError(null);
              try {
                await call("/api/admin/settings", { method: "PATCH", token, body: settings });
              } catch (err) {
                onError((err as ApiError).message);
              } finally {
                setSaving(false);
              }
            }}
            className="press h-10 rounded-xl bg-accent-500 px-4 text-[12px] font-medium text-void-950 disabled:opacity-50"
          >
            {saving ? "در حال ذخیره" : "ذخیره تنظیمات"}
          </button>
        </div>
      </div>
    </Panel>
  );
}

function Input({
  label,
  value,
  onChange,
  type = "text",
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
}) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-[11px] text-ink-500">{label}</span>
      <input
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-10 w-full rounded-xl border border-white/10 bg-void-850 px-3 text-[12px] text-ink-100 focus:border-accent-500/40 focus:outline-none"
      />
    </label>
  );
}

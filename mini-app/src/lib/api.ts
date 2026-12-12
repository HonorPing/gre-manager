export type ApiErrorShape = { status: number; message: string };

export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

const devUser = new URLSearchParams(window.location.search).get("dev");

function headers(): Record<string, string> {
  const out: Record<string, string> = { "content-type": "application/json" };
  const initData = window.Telegram?.WebApp?.initData;
  if (initData) out["x-telegram-init-data"] = initData;
  else if (devUser) out["x-dev-user"] = devUser;
  return out;
}

export async function api<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const res = await fetch(path, {
    method: init?.method ?? "GET",
    headers: headers(),
    body: init?.body === undefined ? undefined : JSON.stringify(init.body),
    credentials: "same-origin",
  });
  const raw = await res.text();
  let payload: unknown = null;
  try {
    payload = raw ? JSON.parse(raw) : null;
  } catch {
    throw new ApiError(res.status, "پاسخ سرور قابل خواندن نبود");
  }
  if (!res.ok) {
    const message = (payload as { error?: string } | null)?.error ?? `خطای ${res.status}`;
    throw new ApiError(res.status, message);
  }
  return (payload as { data: T }).data;
}

// ---------- shared types (mirror of the API) ----------

export type Product = {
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

export type User = {
  id: number;
  first_name: string;
  last_name: string | null;
  username: string | null;
  locale: "fa" | "en";
  joined_at: string;
  notifications: boolean;
};

export type Service = {
  id: string;
  user_id: number;
  product_id: string;
  name: string;
  volume_gb: number;
  used_gb: number;
  starts_at: string;
  expires_at: string;
  status: "active" | "expired" | "pending";
  config_link: string | null;
  server: string | null;
};

export type Transaction = {
  id: string;
  user_id: number;
  kind: "topup" | "purchase" | "refund";
  amount: number;
  balance_after: number;
  note: string;
  order_id: string | null;
  created_at: string;
};

export type Order = {
  id: string;
  product_id: string;
  volume_gb: number;
  days: number;
  amount: number;
  discount: number;
  total: number;
  status: "pending" | "paid" | "failed" | "cancelled";
  method: "wallet" | "card" | null;
};

export type Ticket = {
  id: string;
  subject: string;
  message: string;
  status: "open" | "answered" | "closed";
  answer: string | null;
  created_at: string;
};

export type Me = { user: User; wallet: { balance: number; currency: string } };
export type Catalog = { products: Product[]; announcements: string[] };
export type WalletInfo = {
  balance: number;
  currency: string;
  topup: { card_number: string; card_holder: string; support: string };
  transactions: Transaction[];
};

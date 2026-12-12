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

export type Order = {
  id: string;
  user_id: number;
  product_id: string;
  volume_gb: number;
  days: number;
  amount: number;
  discount: number;
  total: number;
  status: "pending" | "paid" | "failed" | "cancelled";
  method: "wallet" | "card" | null;
  created_at: string;
  paid_at: string | null;
  service_id: string | null;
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

export type Ticket = {
  id: string;
  user_id: number;
  subject: string;
  message: string;
  status: "open" | "answered" | "closed";
  answer: string | null;
  created_at: string;
};

export type Settings = {
  brand_name: string;
  support_username: string;
  usd_per_gb: number;
  currency: string;
  card_number: string;
  card_holder: string;
  announcements: string[];
};

export type Store = {
  version: number;
  users: User[];
  products: Product[];
  services: Service[];
  orders: Order[];
  transactions: Transaction[];
  tickets: Ticket[];
  settings: Settings;
};

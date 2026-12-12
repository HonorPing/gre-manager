import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { Store } from "./types.js";

const defaultStore = (): Store => ({
  version: 1,
  users: [],
  products: [
    {
      id: "p-volume-30",
      name: "بسته ۳۰ گیگ",
      description: "مناسب استفاده روزمره، سرعت کامل، بدون محدودیت دستگاه",
      price_per_gb: 4500,
      min_gb: 10,
      max_gb: 200,
      default_gb: 30,
      days_options: [30, 60, 90],
      default_days: 30,
      active: true,
      tag: "پرفروش",
    },
    {
      id: "p-volume-60",
      name: "بسته ۶۰ گیگ",
      description: "برای کار و استریم؛ حجم بیشتر با نرخ هر گیگ کمتر",
      price_per_gb: 3900,
      min_gb: 20,
      max_gb: 500,
      default_gb: 60,
      days_options: [30, 60, 90],
      default_days: 60,
      active: true,
      tag: null,
    },
    {
      id: "p-unlimited",
      name: "بسته نامحدود",
      description: "بدون شمارش حجم، تا سقف سیاست مصرف منصفانه",
      price_per_gb: 0,
      min_gb: 1,
      max_gb: 1,
      default_gb: 1,
      days_options: [30],
      default_days: 30,
      active: false,
      tag: "به‌زودی",
    },
  ],
  services: [],
  orders: [],
  transactions: [],
  tickets: [],
  settings: {
    brand_name: "HonorPing",
    support_username: "",
    usd_per_gb: 0,
    currency: "تومان",
    card_number: "",
    card_holder: "",
    announcements: [],
  },
});

export class FileStore {
  readonly path: string;
  private data: Store | null = null;
  private queue: Promise<void> = Promise.resolve();

  constructor(dataDir: string) {
    this.path = join(dataDir, "store.json");
  }

  async load(): Promise<Store> {
    if (this.data) return this.data;
    try {
      const raw = await readFile(this.path, "utf8");
      const parsed = JSON.parse(raw) as Store;
      this.data = { ...defaultStore(), ...parsed };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
      this.data = defaultStore();
      await this.persist();
    }
    return this.data;
  }

  async read<T>(fn: (store: Store) => T): Promise<T> {
    const store = await this.load();
    return fn(store);
  }

  async update<T>(fn: (store: Store) => T): Promise<T> {
    const store = await this.load();
    const result = fn(store);
    await this.persist();
    return result;
  }

  private seq = 0;

  private async persist(): Promise<void> {
    const data = this.data;
    if (!data) return;
    const previous = this.queue;
    this.queue = (async () => {
      await previous;
      await mkdir(dirname(this.path), { recursive: true });
      const tmp = `${this.path}.${process.pid}.${++this.seq}.tmp`;
      await writeFile(tmp, `${JSON.stringify(data, null, 2)}\n`, "utf8");
      await rename(tmp, this.path);
    })();
    await this.queue;
  }
}

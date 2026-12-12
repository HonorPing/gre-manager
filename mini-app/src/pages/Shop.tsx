import { useMemo, useState } from "react";
import { api, ApiError, type Order, type Product, type Service } from "../lib/api";
import { useApp } from "../lib/app";
import { Link, useRouter } from "../lib/router";
import { Button, Card, Chip, Sheet, useToast } from "../components/ui";
import { copy, gb, haptic, money, num } from "../lib/format";

type Invoice = {
  order: Order;
  wallet: { balance: number; enough: boolean };
  card: { number: string; holder: string };
};

export default function ShopPage() {
  const { catalog, wallet, reloadWallet, reloadServices } = useApp();
  const { navigate } = useRouter();
  const toast = useToast();
  const currency = wallet?.currency ?? "تومان";

  const products = catalog?.products ?? [];
  const [productId, setProductId] = useState<string | null>(products[0]?.id ?? null);
  const product: Product | null = products.find((p) => p.id === (productId ?? products[0]?.id)) ?? null;
  const [volume, setVolume] = useState<number | null>(null);
  const [days, setDays] = useState<number | null>(null);
  const [invoice, setInvoice] = useState<Invoice | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ service: Service | null; pending: boolean } | null>(null);

  const currentProduct = product;
  const selectedVolume = currentProduct ? (volume ?? currentProduct.default_gb) : 1;
  const selectedDays = currentProduct ? (days ?? currentProduct.default_days) : 30;

  const price = useMemo(() => {
    if (!currentProduct) return 0;
    return Math.round((currentProduct.price_per_gb * selectedVolume * (selectedDays / currentProduct.default_days)) / 1000) * 1000;
  }, [currentProduct, selectedVolume, selectedDays]);

  const step = currentProduct && currentProduct.max_gb - currentProduct.min_gb > 40 ? 5 : 1;

  function selectProduct(p: Product) {
    setProductId(p.id);
    setVolume(null);
    setDays(null);
    setError(null);
    haptic("light");
  }

  async function createInvoice() {
    if (!currentProduct) return;
    setBusy(true);
    setError(null);
    try {
      const data = await api<Invoice>("/api/orders", {
        method: "POST",
        body: { product_id: currentProduct.id, volume_gb: selectedVolume, days: selectedDays },
      });
      setInvoice(data);
      haptic("light");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "ساخت سفارش انجام نشد");
    } finally {
      setBusy(false);
    }
  }

  async function pay(method: "wallet" | "card") {
    if (!invoice) return;
    setBusy(true);
    setError(null);
    try {
      const data = await api<{ service: Service | null; pending: boolean }>(`/api/orders/${invoice.order.id}/pay`, {
        method: "POST",
        body: { method },
      });
      await Promise.all([reloadWallet(), reloadServices()]);
      setDone({ service: data.service, pending: data.pending });
      haptic(data.pending ? "light" : "success");
      if (!data.pending) toast.show("پرداخت با موفقیت انجام شد");
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "پرداخت انجام نشد";
      setError(message);
      haptic("error");
    } finally {
      setBusy(false);
    }
  }

  function closeSheet() {
    setInvoice(null);
    setDone(null);
    setError(null);
  }

  return (
    <div className="flex flex-col gap-4">
      <header className="flex items-end justify-between">
        <div>
          <p className="text-[11px] text-ink-500">فروشگاه</p>
          <h1 className="mt-1 text-[20px] font-semibold text-ink-100">بسته خود را بسازید</h1>
        </div>
        <Chip tone="neutral">کیف پول: {money(wallet?.balance ?? 0, currency)}</Chip>
      </header>

      {!products.length ? (
        <Card className="p-6 text-center text-[13px] text-ink-500">در حال حاضر بسته‌ای برای فروش فعال نیست.</Card>
      ) : (
        <>
          <div className="flex flex-col gap-2">
            {products.map((p) => {
              const active = p.id === currentProduct?.id;
              return (
                <button key={p.id} type="button" onClick={() => selectProduct(p)} aria-pressed={active} className="press text-start">
                  <Card
                    className={`p-4 transition-colors ${
                      active ? "border-accent-500/35 bg-accent-500/[0.06] shadow-glow" : "hover:border-white/10"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-ink-100">{p.name}</p>
                        <p className="mt-1 text-[11px] leading-5 text-ink-500">{p.description}</p>
                      </div>
                      {p.tag ? <Chip tone="amber">{p.tag}</Chip> : null}
                    </div>
                    <div className="mt-3 flex items-end justify-between">
                      <p className="num text-[15px] text-accent-300">
                        {money(p.price_per_gb * p.default_gb, currency)}
                        <span className="ms-1 text-[11px] text-ink-500">/ {num(p.default_days)} روز</span>
                      </p>
                      <span className="text-[11px] text-ink-700">هر گیگ {money(p.price_per_gb, currency)}</span>
                    </div>
                  </Card>
                </button>
              );
            })}
          </div>

          {currentProduct ? (
            <Card className="flex flex-col gap-4 p-4">
              <div>
                <div className="flex items-center justify-between">
                  <p className="text-[13px] text-ink-300">حجم</p>
                  <p className="num text-[15px] text-ink-100">{gb(selectedVolume)}</p>
                </div>
                <div className="mt-3 flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setVolume(Math.max(currentProduct.min_gb, selectedVolume - step))}
                    className="press h-9 w-9 rounded-xl border border-white/10 bg-white/[0.03] text-lg leading-none text-ink-300"
                    aria-label="کاهش حجم"
                    disabled={selectedVolume <= currentProduct.min_gb}
                  >
                    −
                  </button>
                  <input
                    type="range"
                    aria-label="انتخاب حجم"
                    min={currentProduct.min_gb}
                    max={currentProduct.max_gb}
                    step={step}
                    value={selectedVolume}
                    onChange={(e) => setVolume(Number(e.target.value))}
                    className="h-1.5 flex-1 accent-[#23c089]"
                  />
                  <button
                    type="button"
                    onClick={() => setVolume(Math.min(currentProduct.max_gb, selectedVolume + step))}
                    className="press h-9 w-9 rounded-xl border border-white/10 bg-white/[0.03] text-lg leading-none text-ink-300"
                    aria-label="افزایش حجم"
                    disabled={selectedVolume >= currentProduct.max_gb}
                  >
                    +
                  </button>
                </div>
                <p className="mt-2 text-[11px] text-ink-700">
                  از {num(currentProduct.min_gb)} تا {num(currentProduct.max_gb)} گیگ
                </p>
              </div>

              <div>
                <p className="mb-2 text-[13px] text-ink-300">مدت</p>
                <div className="flex gap-2">
                  {currentProduct.days_options.map((d) => {
                    const active = d === selectedDays;
                    return (
                      <button
                        key={d}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setDays(d)}
                        className={`press num h-10 flex-1 rounded-2xl border text-[13px] transition-colors ${
                          active
                            ? "border-accent-500/40 bg-accent-500/12 text-accent-200"
                            : "border-white/10 bg-void-850 text-ink-300"
                        }`}
                      >
                        {num(d)} روز
                      </button>
                    );
                  })}
                </div>
              </div>

              {error && !invoice ? <p className="text-[12px] text-danger-400">{error}</p> : null}

              <div className="flex items-center justify-between border-t border-white/[0.06] pt-3">
                <div>
                  <p className="text-[11px] text-ink-500">مبلغ قابل پرداخت</p>
                  <p className="num text-[17px] font-semibold text-ink-100">{money(price, currency)}</p>
                </div>
                <Button onClick={() => void createInvoice()} loading={busy}>
                  ادامه
                </Button>
              </div>
            </Card>
          ) : null}
        </>
      )}

      <Sheet open={Boolean(invoice)} onClose={closeSheet} title={done ? "نتیجه پرداخت" : "فاکتور"}>
        {invoice && !done ? (
          <div className="flex flex-col gap-3">
            <div className="rounded-xl2 border border-white/[0.06] bg-void-850 p-3.5">
              <Arrange label="بسته" value={product?.name ?? invoice.order.product_id} />
              <Arrange label="حجم" value={gb(invoice.order.volume_gb)} />
              <Arrange label="مدت" value={`${num(invoice.order.days)} روز`} />
              <div className="my-2.5 h-px bg-white/[0.06]" />
              <Arrange label="تخفیف" value={money(invoice.order.discount, currency)} />
              <Arrange label="مبلغ نهایی" value={money(invoice.order.total, currency)} strong />
            </div>

            <div className="flex items-center justify-between rounded-2xl border border-white/[0.06] px-3.5 py-3">
              <span className="text-[12px] text-ink-300">کیف پول</span>
              <span className="num text-[12px] text-ink-100">{money(invoice.wallet.balance, currency)}</span>
            </div>

            {error ? <p className="text-[12px] text-danger-400">{error}</p> : null}

            <Button full onClick={() => void pay("wallet")} loading={busy} disabled={!invoice.wallet.enough}>
              پرداخت از کیف پول
            </Button>
            {!invoice.wallet.enough ? (
              <div className="flex items-center justify-between rounded-2xl border border-amberish-400/25 bg-amberish-400/[0.07] px-3.5 py-3 text-[12px] text-amberish-400">
                <span>موجودی کافی نیست</span>
                <Link to="/wallet" onClick={closeSheet} className="underline underline-offset-4">
                  افزایش موجودی
                </Link>
              </div>
            ) : null}
            <Button full variant="ghost" onClick={() => void pay("card")} loading={busy} disabled={!invoice.card.number}>
              کارت به کارت
            </Button>
            {!invoice.card.number ? (
              <p className="text-[11px] text-ink-700">شماره کارت در پنل مدیریت ثبت نشده؛ فعلاً فقط کیف پول فعال است.</p>
            ) : null}
          </div>
        ) : null}

        {done ? (
          <div className="flex flex-col gap-4 pb-1 text-center">
            <div className="success-check mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-accent-500/15 text-accent-300">
              {done.pending ? (
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
                  <circle cx="12" cy="12" r="9" />
                  <path d="M12 8v4l3 2" strokeLinecap="round" />
                </svg>
              ) : (
                <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M5 13l4 4 10-10" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              )}
            </div>
            <div>
              <p className="text-sm text-ink-100">{done.pending ? "سفارش در انتظار تأیید پرداخت" : "سرویس شما فعال شد"}</p>
              <p className="mt-1 text-[11px] leading-5 text-ink-500">
                {done.pending
                  ? "پس از کارت به کارت، شماره پیگیری را برای پشتیبانی بفرستید تا سرویس فعال شود."
                  : "می‌توانید از صفحه سرویس‌ها جزئیات و مصرف را ببینید."}
              </p>
            </div>
            <div className="flex gap-2">
              {done.service ? (
                <Button
                  full
                  onClick={() => {
                    closeSheet();
                    navigate(`/services/${done.service!.id}`);
                  }}
                >
                  مشاهده سرویس
                </Button>
              ) : (
                <Button full onClick={closeSheet}>
                  متوجه شدم
                </Button>
              )}
            </div>
          </div>
        ) : null}
      </Sheet>

      {invoice && !done && invoice.card.number ? (
        <div className="rounded-xl2 border border-white/[0.06] bg-void-850 p-3.5 text-[12px] text-ink-300">
          <div className="flex items-center justify-between">
            <span>کارت به کارت</span>
            <button
              type="button"
              onClick={async () => {
                const ok = await copy(invoice.card.number);
                toast.show(ok ? "شماره کارت کپی شد" : "کپی نشد", ok ? "ok" : "err");
              }}
              className="press text-accent-300"
            >
              کپی شماره کارت
            </button>
          </div>
          <p className="num mt-2 text-ink-100" dir="ltr">
            {invoice.card.number}
          </p>
          <p className="mt-1 text-[11px] text-ink-700">{invoice.card.holder}</p>
        </div>
      ) : null}

      <p className="px-1 text-[11px] leading-5 text-ink-700">
        پرداخت با کیف پول بلافاصله اعمال می‌شود. کارت به کارت تا تأیید پشتیبانی در وضعیت در انتظار می‌ماند.
      </p>
    </div>
  );
}

function Arrange({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex items-center justify-between py-1">
      <span className="text-[12px] text-ink-500">{label}</span>
      <span className={`num text-[12px] ${strong ? "text-[14px] font-semibold text-ink-100" : "text-ink-300"}`}>{value}</span>
    </div>
  );
}

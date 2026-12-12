import { useApp } from "../lib/app";
import { Link } from "../lib/router";
import { Card, Chip, Divider, EmptyState, Progress, Button } from "../components/ui";
import { date, daysLeft, gb, money, num, percent, relative, signedMoney } from "../lib/format";

export default function HomePage() {
  const { me, services, wallet, catalog } = useApp();
  const currency = wallet?.currency ?? "تومان";
  const active = services.filter((s) => s.status === "active");
  const primary = active[0];
  const recent = (wallet?.transactions ?? []).slice(0, 3);
  const firstName = me?.user.first_name ?? "";
  const announcements = catalog?.announcements ?? [];

  return (
    <div className="rise flex flex-col gap-4">
      <header className="flex items-end justify-between">
        <div>
          <p className="text-[11px] text-ink-500">خوش آمدید</p>
          <h1 className="mt-1 text-[22px] font-semibold leading-tight text-ink-100">{firstName || "کاربر HonorPing"}</h1>
        </div>
        <Link to="/settings" ariaLabel="تنظیمات" className="press rounded-2xl border border-white/10 bg-white/[0.03] p-2.5 text-ink-300">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2V21a2 2 0 1 1-4 0v-.1A1.7 1.7 0 0 0 7 19.4a1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.7 1.7 0 0 0 2 15a2 2 0 0 1 0-4 1.7 1.7 0 0 0 1.9-1.1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.7 1.7 0 0 0 9 4.6 2 2 0 0 1 11 2.6a2 2 0 0 1 4 0 1.7 1.7 0 0 0 1.1 1.9 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1A1.7 1.7 0 0 0 21 9v.1a2 2 0 0 1 0 4z" />
          </svg>
        </Link>
      </header>

      <Card className="relative overflow-hidden p-4">
        <div className="pointer-events-none absolute -left-10 -top-14 h-36 w-36 rounded-full bg-accent-500/12 blur-2xl" />
        <div className="flex items-start justify-between">
          <div>
            <p className="text-[11px] text-ink-500">موجودی کیف پول</p>
            <p className="num mt-1.5 text-[26px] font-semibold leading-none text-ink-100">
              {money(wallet?.balance ?? 0, currency)}
            </p>
          </div>
          <Chip tone={active.length ? "accent" : "neutral"}>
            {active.length ? `${num(active.length)} سرویس فعال` : "بدون سرویس فعال"}
          </Chip>
        </div>
        <div className="mt-4 flex gap-2">
          <Link to="/shop" className="press flex h-10 flex-1 items-center justify-center rounded-2xl bg-accent-500 text-[13px] font-medium text-void-950">
            خرید سرویس
          </Link>
          <Link to="/wallet" className="press flex h-10 flex-1 items-center justify-center rounded-2xl border border-white/10 bg-white/[0.03] text-[13px] text-ink-100">
            افزایش موجودی
          </Link>
        </div>
      </Card>

      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between px-1">
          <h2 className="text-[13px] text-ink-300">سرویس اصلی</h2>
          <Link to="/services" className="text-[11px] text-ink-500 hover:text-ink-300">
            همه سرویس‌ها
          </Link>
        </div>
        {primary ? (
          <Link to={`/services/${primary.id}`} className="press block">
            <Card className="lift p-4">
              <div className="flex items-center justify-between">
                <p className="text-sm font-medium text-ink-100">{primary.name}</p>
                <Chip tone="accent">{num(daysLeft(primary.expires_at))} روز مانده</Chip>
              </div>
              <p className="mt-1 text-[11px] text-ink-500">
                {gb(primary.volume_gb - primary.used_gb)} باقی‌مانده از {gb(primary.volume_gb)}
              </p>
              <Progress className="mt-3" value={100 - percent(primary.used_gb, primary.volume_gb)} />
              <div className="mt-2 flex items-center justify-between text-[11px] text-ink-700">
                <span>مصرف: {gb(primary.used_gb)}</span>
                <span>انقضا: {date(primary.expires_at)}</span>
              </div>
            </Card>
          </Link>
        ) : (
          <EmptyState
            title="هنوز سرویسی ندارید"
            hint="اولین بسته را از فروشگاه انتخاب کنید."
            action={
              <Link to="/shop" className="press mt-1 inline-flex h-10 items-center rounded-2xl bg-accent-500 px-4 text-[13px] font-medium text-void-950">
                رفتن به فروشگاه
              </Link>
            }
          />
        )}
      </section>

      {announcements.length ? (
        <Card className="p-4">
          <p className="text-[11px] text-amberish-400">اطلاعیه</p>
          <p className="mt-2 text-[13px] leading-6 text-ink-300">{announcements[0]}</p>
        </Card>
      ) : null}

      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between px-1">
          <h2 className="text-[13px] text-ink-300">پیشنهاد سریع</h2>
          <Link to="/shop" className="text-[11px] text-ink-500 hover:text-ink-300">
            فروشگاه
          </Link>
        </div>
        <div className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {(catalog?.products ?? []).slice(0, 3).map((p) => (
            <Link key={p.id} to="/shop" className="press block w-[62%] shrink-0">
              <Card className="h-full p-3.5">
                <div className="flex items-center justify-between">
                  <p className="text-[13px] font-medium text-ink-100">{p.name}</p>
                  {p.tag ? <Chip tone="amber">{p.tag}</Chip> : null}
                </div>
                <p className="num mt-3 text-[15px] text-accent-300">{money(p.price_per_gb * p.default_gb, currency)}</p>
                <p className="mt-1 text-[11px] text-ink-500">هر گیگ {money(p.price_per_gb, currency)}</p>
              </Card>
            </Link>
          ))}
        </div>
      </section>

      <Card className="overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3">
          <h2 className="text-[13px] text-ink-300">آخرین تراکنش‌ها</h2>
          <Link to="/transactions" className="text-[11px] text-ink-500 hover:text-ink-300">
            همه
          </Link>
        </div>
        <Divider />
        {recent.length ? (
          recent.map((tx, i) => (
            <div key={tx.id}>
              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <p className="truncate text-[13px] text-ink-100">{tx.note}</p>
                  <p className="mt-0.5 text-[11px] text-ink-700">{relative(tx.created_at)}</p>
                </div>
                <span className={`num text-[13px] ${tx.amount < 0 ? "text-ink-300" : "text-accent-300"}`}>
                  {signedMoney(tx.amount, currency)}
                </span>
              </div>
              {i < recent.length - 1 ? <Divider /> : null}
            </div>
          ))
        ) : (
          <div className="px-4 py-6 text-center text-[12px] text-ink-500">هنوز تراکنشی ثبت نشده است.</div>
        )}
      </Card>

      <Link to="/support" className="press block">
        <Card className="flex items-center justify-between p-4">
          <div>
            <p className="text-[13px] text-ink-100">پشتیبانی</p>
            <p className="mt-0.5 text-[11px] text-ink-500">سوال یا مشکل دارید؟ تیکت بفرستید.</p>
          </div>
          <Button size="sm" variant="ghost">
            گفتگو
          </Button>
        </Card>
      </Link>
    </div>
  );
}

import { useEffect, useState } from "react";
import { api, ApiError, type Product, type Service } from "../lib/api";
import { Link, useRouter } from "../lib/router";
import { Button, Card, Chip, Divider, Row, Skeleton, useToast } from "../components/ui";
import { copy, date, daysLeft, gb, num, percent } from "../lib/format";

export default function ServiceDetailPage({ id }: { id: string }) {
  const { back } = useRouter();
  const toast = useToast();
  const [service, setService] = useState<Service | null>(null);
  const [product, setProduct] = useState<Product | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    api<{ service: Service; product: Product | null }>(`/api/services/${id}`)
      .then((data) => {
        if (!alive) return;
        setService(data.service);
        setProduct(data.product);
      })
      .catch((err) => {
        if (alive) setError(err instanceof ApiError ? err.message : "دریافت سرویس انجام نشد");
      });
    return () => {
      alive = false;
    };
  }, [id]);

  if (error) {
    return (
      <div className="flex flex-col gap-4 py-8 text-center">
        <p className="text-sm text-ink-100">{error}</p>
        <Button variant="ghost" onClick={() => back()}>
          بازگشت
        </Button>
      </div>
    );
  }

  if (!service) {
    return (
      <div className="flex flex-col gap-3">
        <Skeleton className="h-10 w-40" />
        <Skeleton className="h-44" />
        <Skeleton className="h-32" />
      </div>
    );
  }

  const remaining = Math.max(0, service.volume_gb - service.used_gb);
  const usedPct = percent(service.used_gb, service.volume_gb);
  const left = daysLeft(service.expires_at);
  const circumference = 2 * Math.PI * 52;

  return (
    <div className="rise flex flex-col gap-4">
      <header className="flex items-center justify-between">
        <button type="button" onClick={() => back()} className="press rounded-2xl border border-white/10 bg-white/[0.03] p-2.5 text-ink-300" aria-label="بازگشت">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
            <path d="M9 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        <Chip tone={service.status === "active" ? "accent" : service.status === "expired" ? "danger" : "amber"}>
          {service.status === "active" ? "فعال" : service.status === "expired" ? "منقضی" : "در انتظار"}
        </Chip>
      </header>

      <div>
        <p className="text-[11px] text-ink-500">{product?.name ?? "سرویس"}</p>
        <h1 className="mt-1 text-[20px] font-semibold text-ink-100">{service.name}</h1>
      </div>

      <Card className="flex items-center gap-5 p-5">
        <div className="relative h-32 w-32 shrink-0">
          <svg viewBox="0 0 120 120" className="h-full w-full -rotate-90">
            <circle cx="60" cy="60" r="52" fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth="9" />
            <circle
              cx="60"
              cy="60"
              r="52"
              fill="none"
              stroke="url(#gauge)"
              strokeWidth="9"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={circumference * (usedPct / 100)}
              style={{ transition: "stroke-dashoffset 600ms cubic-bezier(0.16,1,0.3,1)" }}
            />
            <defs>
              <linearGradient id="gauge" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#7FE9BC" />
                <stop offset="100%" stopColor="#23C089" />
              </linearGradient>
            </defs>
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center">
            <span className="num text-[20px] font-semibold text-ink-100">{num(usedPct)}٪</span>
            <span className="mt-0.5 text-[10px] text-ink-500">مصرف</span>
          </div>
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-[11px] text-ink-500">باقی‌مانده</p>
          <p className="num mt-1 text-[22px] font-semibold leading-none text-ink-100">{gb(remaining)}</p>
          <p className="num mt-2 text-[11px] text-ink-500">از {gb(service.volume_gb)}</p>
          <p className="mt-3 text-[11px] text-ink-700">{num(left)} روز تا انقضا</p>
        </div>
      </Card>

      <Card className="overflow-hidden">
        <Row label="حجم کل" value={<span className="num">{gb(service.volume_gb)}</span>} />
        <Divider />
        <Row label="مصرف‌شده" value={<span className="num">{gb(service.used_gb)}</span>} />
        <Divider />
        <Row label="تاریخ انقضا" value={date(service.expires_at)} />
        <Divider />
        <Row label="سرور" value={service.server ?? "تخصیص نیافته"} />
      </Card>

      <Card className="p-4">
        <p className="text-[12px] text-ink-300">لینک اتصال</p>
        {service.config_link ? (
          <div className="mt-2 flex items-center gap-2">
            <input
              readOnly
              value={service.config_link}
              dir="ltr"
              className="h-10 min-w-0 flex-1 rounded-xl border border-white/10 bg-void-850 px-3 text-[11px] text-ink-300"
            />
            <Button
              size="sm"
              variant="ghost"
              onClick={async () => {
                const ok = await copy(service.config_link ?? "");
                toast.show(ok ? "لینک کپی شد" : "کپی نشد", ok ? "ok" : "err");
              }}
            >
              کپی
            </Button>
          </div>
        ) : (
          <p className="mt-2 text-[11px] leading-5 text-ink-700">
            کانفیگ هنوز توسط پشتیبانی تنظیم نشده است. به‌محض آماده شدن، همین‌جا نمایش داده می‌شود.
          </p>
        )}
      </Card>

      <div className="flex gap-2">
        <Link to="/shop" className="press flex h-12 flex-1 items-center justify-center rounded-2xl bg-accent-500 text-[14px] font-medium text-void-950">
          خرید بسته جدید
        </Link>
        <Link to="/support" className="press flex h-12 flex-1 items-center justify-center rounded-2xl border border-white/10 bg-white/[0.03] text-[14px] text-ink-100">
          پشتیبانی
        </Link>
      </div>
    </div>
  );
}

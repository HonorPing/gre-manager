import { Link } from "../lib/router";
import { useApp } from "../lib/app";
import { Card, Chip, EmptyState, Progress } from "../components/ui";
import { date, daysLeft, gb, num, percent } from "../lib/format";

export default function ServicesPage() {
  const { services } = useApp();

  return (
    <div className="rise flex flex-col gap-4">
      <header>
        <p className="text-[11px] text-ink-500">سرویس‌ها</p>
        <h1 className="mt-1 text-[20px] font-semibold text-ink-100">اشتراک‌های من</h1>
      </header>

      {services.length === 0 ? (
        <EmptyState
          title="هنوز سرویسی فعال نیست"
          hint="بعد از خرید، سرویس‌ها و مصرفشان اینجا نمایش داده می‌شود."
          action={
            <Link to="/shop" className="press mt-1 inline-flex h-10 items-center rounded-2xl bg-accent-500 px-4 text-[13px] font-medium text-void-950">
              خرید بسته
            </Link>
          }
        />
      ) : (
        <div className="flex flex-col gap-2">
          {services.map((s) => {
            const left = daysLeft(s.expires_at);
            const remaining = Math.max(0, s.volume_gb - s.used_gb);
            const tone = s.status === "active" ? "accent" : s.status === "expired" ? "danger" : "amber";
            return (
              <Link key={s.id} to={`/services/${s.id}`} className="press block">
                <Card className="lift p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-sm font-medium text-ink-100">{s.name}</p>
                      <p className="mt-1 text-[11px] text-ink-500">
                        {s.server ? `سرور ${s.server}` : "سرور در انتظار تخصیص"}
                      </p>
                    </div>
                    <Chip tone={tone}>
                      {s.status === "active" ? `${num(left)} روز مانده` : s.status === "expired" ? "منقضی" : "در انتظار"}
                    </Chip>
                  </div>
                  <Progress className="mt-3" value={100 - percent(s.used_gb, s.volume_gb)} />
                  <div className="mt-2 flex items-center justify-between text-[11px] text-ink-700">
                    <span className="num">{gb(remaining)} باقی‌مانده</span>
                    <span>تا {date(s.expires_at)}</span>
                  </div>
                </Card>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}

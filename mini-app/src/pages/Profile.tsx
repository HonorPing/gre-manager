import { useState } from "react";
import { api, type User } from "../lib/api";
import { useApp } from "../lib/app";
import { useRouter } from "../lib/router";
import { Button, Card, Chip, Divider, Row, useToast } from "../components/ui";
import { date, money, num } from "../lib/format";

export default function ProfilePage() {
  const { me, services, wallet } = useApp();
  const { navigate } = useRouter();
  const toast = useToast();
  const [user, setUser] = useState<User | null>(me?.user ?? null);
  const currency = wallet?.currency ?? "تومان";
  const active = services.filter((s) => s.status === "active");

  async function toggleNotifications() {
    if (!user) return;
    const next = !user.notifications;
    setUser({ ...user, notifications: next });
    try {
      await api<{ user: User }>("/api/me", { method: "PATCH", body: { notifications: next } });
      toast.show(next ? "اعلان‌ها روشن شد" : "اعلان‌ها خاموش شد");
    } catch {
      setUser({ ...user, notifications: !next });
      toast.show("ذخیره نشد", "err");
    }
  }

  if (!user) return null;
  const name = [user.first_name, user.last_name].filter(Boolean).join(" ");

  return (
    <div className="rise flex flex-col gap-4">
      <header>
        <p className="text-[11px] text-ink-500">پروفایل</p>
        <h1 className="mt-1 text-[20px] font-semibold text-ink-100">حساب من</h1>
      </header>

      <Card className="flex items-center gap-4 p-4">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-accent-500/12 text-[18px] font-semibold text-accent-200">
          {user.first_name.slice(0, 1)}
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-medium text-ink-100">{name || "کاربر"}</p>
          <p className="mt-0.5 text-[11px] text-ink-500" dir="ltr">
            {user.username ? `@${user.username}` : `ID ${user.id}`}
          </p>
          <p className="mt-1 text-[10px] text-ink-700">عضویت از {date(user.joined_at)}</p>
        </div>
        <Chip tone={active.length ? "accent" : "neutral"}>{num(active.length)} فعال</Chip>
      </Card>

      <Card className="overflow-hidden">
        <Row label="موجودی کیف پول" value={<span className="num">{money(wallet?.balance ?? 0, currency)}</span>} chevron onClick={() => navigate("/wallet")} />
        <Divider />
        <Row label="اعلان‌ها" value={<Switch on={user.notifications} onChange={() => void toggleNotifications()} />} onClick={() => void toggleNotifications()} />
        <Divider />
        <Row label="تنظیمات" chevron onClick={() => navigate("/settings")} />
      </Card>

      <Card className="overflow-hidden">
        <Row label="سرویس‌ها" chevron value={<span className="num text-[11px] text-ink-500">{num(services.length)}</span>} onClick={() => navigate("/services")} />
        <Divider />
        <Row label="تراکنش‌ها" chevron onClick={() => navigate("/transactions")} />
        <Divider />
        <Row label="پشتیبانی" chevron onClick={() => navigate("/support")} />
      </Card>

      <p className="px-1 text-[11px] text-ink-700">
        شناسه کاربر: <span className="num">{user.id}</span>
      </p>

      <Button
        variant="ghost"
        full
        onClick={() => {
          const app = window.Telegram?.WebApp;
          if (app?.close) app.close();
          else toast.show("برای بستن اپ، از دکمه تلگرام استفاده کنید");
        }}
      >
        بستن مینی‌اپ
      </Button>
    </div>
  );
}

function Switch({ on, onChange }: { on: boolean; onChange: () => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label="وضعیت اعلان‌ها"
      onClick={onChange}
      className={`press relative h-6 w-11 rounded-full transition-colors ${on ? "bg-accent-500/80" : "bg-white/10"}`}
    >
      <span
        className="absolute top-0.5 h-5 w-5 rounded-full bg-void-950 transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)]"
        style={{ right: 2, transform: on ? "translateX(-20px)" : "none" }}
      />
    </button>
  );
}

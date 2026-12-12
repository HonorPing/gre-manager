import { useState } from "react";
import { api, type User } from "../lib/api";
import { useApp } from "../lib/app";
import { useRouter } from "../lib/router";
import { Button, Card, Divider, Row, useToast } from "../components/ui";

const VERSION = "1.0.0";

export default function SettingsPage() {
  const { me, settings } = useApp();
  const { back, navigate } = useRouter();
  const toast = useToast();
  const [user, setUser] = useState<User | null>(me?.user ?? null);
  const [busy, setBusy] = useState(false);

  async function save(patch: Partial<Pick<User, "notifications" | "locale">>) {
    if (!user) return;
    const previous = user;
    setUser({ ...user, ...patch });
    setBusy(true);
    try {
      await api<{ user: User }>("/api/me", { method: "PATCH", body: patch });
      toast.show("ذخیره شد");
    } catch {
      setUser(previous);
      toast.show("ذخیره نشد", "err");
    } finally {
      setBusy(false);
    }
  }

  if (!user) return null;

  return (
    <div className="rise flex flex-col gap-4">
      <header className="flex items-center justify-between">
        <div>
          <p className="text-[11px] text-ink-500">تنظیمات</p>
          <h1 className="mt-1 text-[20px] font-semibold text-ink-100">تنظیمات برنامه</h1>
        </div>
        <Button size="sm" variant="ghost" onClick={() => back()}>
          بازگشت
        </Button>
      </header>

      <Card className="overflow-hidden">
        <Row
          label="اعلان‌ها"
          hint="پیام‌های مربوط به انقضا و پرداخت"
          value={
            <Switch
              on={user.notifications}
              disabled={busy}
              onChange={() => void save({ notifications: !user.notifications })}
            />
          }
        />
        <Divider />
        <Row
          label="زبان پنل"
          hint="متن‌های اپ فعلاً فارسی است"
          value={<span className="text-[11px] text-ink-500">فارسی</span>}
        />
        <Divider />
        <Row label="وضعیت حساب" value={<span className="text-[11px] text-accent-300">فعال</span>} />
      </Card>

      <Card className="overflow-hidden">
        <Row label="سرویس‌ها" chevron onClick={() => navigate("/services")} />
        <Divider />
        <Row label="تراکنش‌ها" chevron onClick={() => navigate("/transactions")} />
        <Divider />
        <Row label="پشتیبانی" chevron onClick={() => navigate("/support")} />
        <Divider />
        <Row label="کیف پول" chevron onClick={() => navigate("/wallet")} />
      </Card>

      <Card className="overflow-hidden">
        <Row label="برند" value={settings?.brand_name ?? "HonorPing"} />
        <Divider />
        <Row label="نسخه" value={<span className="num" dir="ltr">{VERSION}</span>} />
        <Divider />
        <Row label="شناسه تلگرام" value={<span className="num" dir="ltr">{user.id}</span>} />
      </Card>

      <p className="px-1 text-[11px] leading-6 text-ink-700">
        پرداخت‌ها فقط از کیف پول یا کارت به کارتِ ثبت‌شده در پنل مدیریت انجام می‌شود. هیچ تراکنشی بدون تأیید مالی
        موفق ثبت نمی‌شود.
      </p>

      <Button
        variant="quiet"
        full
        onClick={() => {
          const app = window.Telegram?.WebApp;
          if (app?.close) app.close();
        }}
      >
        بستن مینی‌اپ
      </Button>
    </div>
  );
}

function Switch({ on, onChange, disabled }: { on: boolean; onChange: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label="وضعیت اعلان‌ها"
      disabled={disabled}
      onClick={onChange}
      className={`press relative h-6 w-11 rounded-full transition-colors disabled:opacity-50 ${on ? "bg-accent-500/80" : "bg-white/10"}`}
    >
      <span
        className="absolute top-0.5 h-5 w-5 rounded-full bg-void-950 transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)]"
        style={{ right: 2, transform: on ? "translateX(-20px)" : "none" }}
      />
    </button>
  );
}

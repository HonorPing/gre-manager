import { useState } from "react";
import { api, ApiError } from "../lib/api";
import { useApp } from "../lib/app";
import { Button, Card, Chip, Field, Sheet, inputClass, useToast } from "../components/ui";
import { dateTime } from "../lib/format";

const FAQ = [
  {
    q: "چطور سرویس جدید بخرم؟",
    a: "از فروشگاه حجم و مدت را انتخاب کنید، فاکتور را ببینید و با کیف پول پرداخت کنید. سرویس بلافاصله فعال می‌شود.",
  },
  {
    q: "پرداخت کارت به کارت چقدر طول می‌کشد؟",
    a: "پس از کارت به کارت، شماره پیگیری را برای پشتیبانی بفرستید؛ سفارش تا تأیید مالی در وضعیت «در انتظار» می‌ماند.",
  },
  {
    q: "مصرف سرویس کجا نمایش داده می‌شود؟",
    a: "در صفحه هر سرویس، نمودار مصرف، حجم باقی‌مانده و روزهای مانده تا انقضا را می‌بینید.",
  },
  {
    q: "اگر موجودی کیف پول کم باشد چه می‌شود؟",
    a: "دکمه پرداخت از کیف پول غیرفعال می‌شود و گزینه افزایش موجودی نمایش داده می‌شود؛ پرداخت ناقص ثبت نمی‌شود.",
  },
];

export default function SupportPage() {
  const { tickets, settings, reloadTickets } = useApp();
  const toast = useToast();
  const [open, setOpen] = useState<number | null>(0);
  const [sheet, setSheet] = useState(false);
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [errors, setErrors] = useState<{ subject?: string; message?: string }>({});
  const [busy, setBusy] = useState(false);

  async function submit() {
    const next: typeof errors = {};
    if (subject.trim().length < 3) next.subject = "موضوع حداقل ۳ نویسه";
    if (message.trim().length < 5) next.message = "متن پیام حداقل ۵ نویسه";
    setErrors(next);
    if (Object.keys(next).length) return;
    setBusy(true);
    try {
      await api("/api/tickets", { method: "POST", body: { subject: subject.trim(), message: message.trim() } });
      await reloadTickets();
      setSheet(false);
      setSubject("");
      setMessage("");
      toast.show("تیکت ثبت شد");
    } catch (err) {
      toast.show(err instanceof ApiError ? err.message : "ثبت تیکت انجام نشد", "err");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rise flex flex-col gap-4">
      <header className="flex items-end justify-between">
        <div>
          <p className="text-[11px] text-ink-500">پشتیبانی</p>
          <h1 className="mt-1 text-[20px] font-semibold text-ink-100">سوالات و تیکت</h1>
        </div>
        <Button size="sm" onClick={() => setSheet(true)}>
          تیکت جدید
        </Button>
      </header>

      <Card className="overflow-hidden">
        {FAQ.map((item, i) => {
          const isOpen = open === i;
          return (
            <div key={item.q}>
              <button
                type="button"
                onClick={() => setOpen(isOpen ? null : i)}
                aria-expanded={isOpen}
                className="press flex w-full items-center justify-between gap-3 px-4 py-3.5 text-start"
              >
                <span className="text-[13px] text-ink-100">{item.q}</span>
                <span className={`text-ink-500 transition-transform duration-300 ${isOpen ? "rotate-45" : ""}`}>+</span>
              </button>
              <div
                className="grid overflow-hidden px-4 text-[12px] leading-6 text-ink-500 transition-[grid-template-rows,opacity] duration-300"
                style={{ gridTemplateRows: isOpen ? "1fr" : "0fr", opacity: isOpen ? 1 : 0 }}
              >
                <p className="min-h-0 pb-3">{item.a}</p>
              </div>
              {i < FAQ.length - 1 ? <div className="mx-4 h-px bg-white/[0.06]" /> : null}
            </div>
          );
        })}
      </Card>

      <section className="flex flex-col gap-2">
        <h2 className="px-1 text-[13px] text-ink-300">تیکت‌های من</h2>
        {tickets.length ? (
          tickets.map((t) => (
            <Card key={t.id} className="p-4">
              <div className="flex items-start justify-between gap-3">
                <p className="text-[13px] text-ink-100">{t.subject}</p>
                <Chip tone={t.status === "answered" ? "accent" : t.status === "closed" ? "neutral" : "amber"}>
                  {t.status === "answered" ? "پاسخ داده شد" : t.status === "closed" ? "بسته" : "باز"}
                </Chip>
              </div>
              <p className="mt-2 text-[12px] leading-6 text-ink-500">{t.message}</p>
              {t.answer ? (
                <div className="mt-3 rounded-xl2 border border-accent-500/20 bg-accent-500/[0.06] p-3">
                  <p className="text-[11px] text-accent-300">پاسخ پشتیبانی</p>
                  <p className="mt-1 text-[12px] leading-6 text-ink-100">{t.answer}</p>
                </div>
              ) : null}
              <p className="mt-2 text-[10px] text-ink-700">{dateTime(t.created_at)}</p>
            </Card>
          ))
        ) : (
          <Card className="p-4 text-center text-[12px] text-ink-500">هنوز تیکتی ثبت نکرده‌اید.</Card>
        )}
      </section>

      {settings?.support_username ? (
        <Card className="flex items-center justify-between p-4">
          <div>
            <p className="text-[13px] text-ink-100">پشتیبانی تلگرام</p>
            <p className="mt-0.5 text-[11px] text-ink-500" dir="ltr">
              @{settings.support_username}
            </p>
          </div>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              const app = window.Telegram?.WebApp;
              const url = `https://t.me/${settings.support_username}`;
              if (app?.openTelegramLink) app.openTelegramLink(url);
              else window.open(url, "_blank", "noopener");
            }}
          >
            شروع گفتگو
          </Button>
        </Card>
      ) : null}

      <Sheet open={sheet} onClose={() => setSheet(false)} title="تیکت جدید">
        <div className="flex flex-col gap-3">
          <Field label="موضوع" error={errors.subject}>
            <input className={inputClass} value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={120} />
          </Field>
          <Field label="متن پیام" error={errors.message} hint="تا ۲۰۰۰ نویسه">
            <textarea
              className={`${inputClass} h-28 resize-none py-2.5 leading-6`}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              maxLength={2000}
            />
          </Field>
          <Button full onClick={() => void submit()} loading={busy}>
            ارسال
          </Button>
        </div>
      </Sheet>
    </div>
  );
}

import { useState } from "react";
import { useApp } from "../lib/app";
import { Link } from "../lib/router";
import { Button, Card, Chip, Divider, EmptyState, Sheet, useToast } from "../components/ui";
import { copy, money, relative, signedMoney } from "../lib/format";

export default function WalletPage() {
  const { wallet, me } = useApp();
  const toast = useToast();
  const [sheet, setSheet] = useState(false);
  const currency = wallet?.currency ?? "تومان";
  const rows = wallet?.transactions ?? [];
  const topup = wallet?.topup;

  return (
    <div className="rise flex flex-col gap-4">
      <header>
        <p className="text-[11px] text-ink-500">کیف پول</p>
        <h1 className="mt-1 text-[20px] font-semibold text-ink-100">موجودی و تراکنش‌ها</h1>
      </header>

      <Card className="relative overflow-hidden p-5">
        <div className="pointer-events-none absolute -right-12 -top-16 h-40 w-40 rounded-full bg-accent-500/12 blur-2xl" />
        <p className="text-[11px] text-ink-500">موجودی فعلی</p>
        <p className="num mt-2 text-[30px] font-semibold leading-none text-ink-100">{money(wallet?.balance ?? 0, currency)}</p>
        <p className="mt-2 text-[11px] text-ink-700">حساب: {me?.user.username ? `@${me.user.username}` : me?.user.id}</p>
        <div className="mt-4 flex gap-2">
          <Button full onClick={() => setSheet(true)}>
            افزایش موجودی
          </Button>
          <Link to="/transactions" className="press flex h-12 flex-1 items-center justify-center rounded-2xl border border-white/10 bg-white/[0.03] text-[14px] text-ink-100">
            همه تراکنش‌ها
          </Link>
        </div>
      </Card>

      <Card className="overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3">
          <h2 className="text-[13px] text-ink-300">تراکنش‌های اخیر</h2>
          <Chip>{rows.length}</Chip>
        </div>
        <Divider />
        {rows.length ? (
          rows.slice(0, 8).map((tx, i) => (
            <div key={tx.id}>
              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <p className="truncate text-[13px] text-ink-100">{tx.note}</p>
                  <p className="mt-0.5 text-[11px] text-ink-700">{relative(tx.created_at)}</p>
                </div>
                <div className="text-end">
                  <p className={`num text-[13px] ${tx.amount < 0 ? "text-ink-300" : "text-accent-300"}`}>
                    {signedMoney(tx.amount, currency)}
                  </p>
                  <p className="num mt-0.5 text-[10px] text-ink-700">مانده {money(tx.balance_after, currency)}</p>
                </div>
              </div>
              {i < Math.min(rows.length, 8) - 1 ? <Divider /> : null}
            </div>
          ))
        ) : (
          <div className="p-4">
            <EmptyState title="تراکنشی نیست" hint="پس از اولین شارژ یا خرید، اینجا نمایش داده می‌شود." />
          </div>
        )}
      </Card>

      <Sheet open={sheet} onClose={() => setSheet(false)} title="افزایش موجودی">
        <div className="flex flex-col gap-3 text-[13px] text-ink-300">
          <p className="leading-6">
            افزایش موجودی به‌صورت کارت به کارت انجام می‌شود. مبلغ را واریز کنید و شماره پیگیری را برای پشتیبانی بفرستید؛
            موجودی پس از تأیید مالی به حساب شما اضافه می‌شود.
          </p>
          {topup?.card_number ? (
            <div className="rounded-xl2 border border-white/[0.06] bg-void-850 p-3.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] text-ink-500">شماره کارت</span>
                <button
                  type="button"
                  className="press text-[12px] text-accent-300"
                  onClick={async () => {
                    const ok = await copy(topup.card_number);
                    toast.show(ok ? "شماره کارت کپی شد" : "کپی نشد", ok ? "ok" : "err");
                  }}
                >
                  کپی
                </button>
              </div>
              <p className="num mt-2 text-[15px] text-ink-100" dir="ltr">
                {topup.card_number}
              </p>
              <p className="mt-1 text-[11px] text-ink-700">{topup.card_holder}</p>
            </div>
          ) : (
            <p className="rounded-xl2 border border-amberish-400/25 bg-amberish-400/[0.07] p-3 text-[12px] text-amberish-400">
              شماره کارت هنوز در پنل مدیریت ثبت نشده است. فعلاً از طریق پشتیبانی هماهنگ کنید.
            </p>
          )}
          <Link
            to="/support"
            onClick={() => setSheet(false)}
            className="press flex h-11 items-center justify-center rounded-2xl border border-white/10 bg-white/[0.03] text-[13px] text-ink-100"
          >
            تماس با پشتیبانی
          </Link>
        </div>
      </Sheet>
    </div>
  );
}

import { useMemo, useState } from "react";
import { useApp } from "../lib/app";
import { Card, Chip, Divider, EmptyState, Segmented } from "../components/ui";
import { dateTime, money, signedMoney } from "../lib/format";

type Filter = "all" | "topup" | "purchase" | "refund";

export default function TransactionsPage() {
  const { wallet, me } = useApp();
  const [filter, setFilter] = useState<Filter>("all");
  const currency = wallet?.currency ?? "تومان";
  const rows = wallet?.transactions ?? [];

  const filtered = useMemo(
    () => (filter === "all" ? rows : rows.filter((tx) => tx.kind === filter)),
    [rows, filter],
  );

  const kinds: Record<string, string> = {
    topup: "شارژ",
    purchase: "خرید",
    refund: "بازگشت",
  };

  return (
    <div className="rise flex flex-col gap-4">
      <header>
        <p className="text-[11px] text-ink-500">تراکنش‌ها</p>
        <h1 className="mt-1 text-[20px] font-semibold text-ink-100">دفتر مالی</h1>
      </header>

      <Segmented<Filter>
        ariaLabel="فیلتر نوع تراکنش"
        value={filter}
        onChange={setFilter}
        options={[
          { value: "all", label: "همه" },
          { value: "topup", label: "شارژ" },
          { value: "purchase", label: "خرید" },
          { value: "refund", label: "بازگشت" },
        ]}
      />

      <Card className="flex items-center justify-between px-4 py-3">
        <span className="text-[11px] text-ink-500">موجودی</span>
        <span className="num text-[13px] text-ink-100">{money(wallet?.balance ?? 0, currency)}</span>
      </Card>

      {filtered.length ? (
        <Card className="overflow-hidden">
          {filtered.map((tx, i) => (
            <div key={tx.id}>
              <div className="flex items-start justify-between gap-3 px-4 py-3.5">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <Chip tone={tx.amount < 0 ? "neutral" : "accent"}>{kinds[tx.kind] ?? tx.kind}</Chip>
                    <p className="truncate text-[13px] text-ink-100">{tx.note}</p>
                  </div>
                  <p className="mt-1.5 text-[11px] text-ink-700">{dateTime(tx.created_at)}</p>
                  <p className="num mt-0.5 text-[10px] text-ink-700">شناسه {tx.id}</p>
                </div>
                <div className="text-end">
                  <p className={`num text-[13px] ${tx.amount < 0 ? "text-ink-300" : "text-accent-300"}`}>
                    {signedMoney(tx.amount, currency)}
                  </p>
                  <p className="num mt-0.5 text-[10px] text-ink-700">{money(tx.balance_after, currency)}</p>
                </div>
              </div>
              {i < filtered.length - 1 ? <Divider /> : null}
            </div>
          ))}
        </Card>
      ) : (
        <EmptyState title="موردی در این دسته نیست" hint="فیلتر دیگری را امتحان کنید." />
      )}

      <p className="px-1 text-[11px] text-ink-700">کاربر: {me?.user.username ? `@${me.user.username}` : me?.user.id}</p>
    </div>
  );
}

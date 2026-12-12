const fa = new Intl.NumberFormat("fa-IR", { maximumFractionDigits: 0 });
const faOne = new Intl.NumberFormat("fa-IR", { maximumFractionDigits: 1 });
const dateFmt = new Intl.DateTimeFormat("fa-IR", { year: "numeric", month: "long", day: "numeric" });
const timeFmt = new Intl.DateTimeFormat("fa-IR", { hour: "2-digit", minute: "2-digit" });

export const num = (n: number): string => fa.format(Math.round(n));
export const num1 = (n: number): string => faOne.format(n);

export function money(amount: number, currency = "تومان"): string {
  return `${num(Math.abs(amount))} ${currency}`;
}

export function signedMoney(amount: number, currency = "تومان"): string {
  const sign = amount < 0 ? "−" : "+";
  return `${sign}${num(Math.abs(amount))} ${currency}`;
}

export function gb(value: number): string {
  return `${num1(value)} گیگ`;
}

export function date(value: string): string {
  return dateFmt.format(new Date(value));
}

export function dateTime(value: string): string {
  const d = new Date(value);
  return `${dateFmt.format(d)} · ${timeFmt.format(d)}`;
}

export function daysLeft(expiresAt: string): number {
  return Math.max(0, Math.ceil((new Date(expiresAt).getTime() - Date.now()) / 86_400_000));
}

export function percent(used: number, total: number): number {
  if (total <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((used / total) * 100)));
}

export function relative(value: string): string {
  const diff = Date.now() - new Date(value).getTime();
  const minutes = Math.round(diff / 60_000);
  if (minutes < 1) return "همین حالا";
  if (minutes < 60) return `${num(minutes)} دقیقه پیش`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${num(hours)} ساعت پیش`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${num(days)} روز پیش`;
  return date(value);
}

export async function copy(value: string): Promise<boolean> {
  const tg = window.Telegram?.WebApp;
  try {
    if (tg?.HapticFeedback) tg.HapticFeedback.impactOccurred("light");
  } catch {
    /* haptics are optional */
  }
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    const area = document.createElement("textarea");
    area.value = value;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(area);
    return ok;
  }
}

export function haptic(kind: "light" | "success" | "error" = "light"): void {
  const hf = window.Telegram?.WebApp?.HapticFeedback;
  if (!hf) return;
  try {
    if (kind === "success") hf.notificationOccurred("success");
    else if (kind === "error") hf.notificationOccurred("error");
    else hf.impactOccurred("light");
  } catch {
    /* haptics are optional */
  }
}

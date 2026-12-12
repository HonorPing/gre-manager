import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";

/* ---------- primitives ---------- */

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div className={`rounded-xl2 border border-white/[0.06] bg-void-900/80 shadow-card ${className}`}>{children}</div>
  );
}

type ButtonProps = {
  children: ReactNode;
  onClick?: () => void;
  type?: "button" | "submit";
  variant?: "primary" | "ghost" | "quiet" | "danger";
  size?: "md" | "sm";
  disabled?: boolean;
  loading?: boolean;
  full?: boolean;
  className?: string;
  ariaLabel?: string;
};

export function Button({
  children,
  onClick,
  type = "button",
  variant = "primary",
  size = "md",
  disabled,
  loading,
  full,
  className = "",
  ariaLabel,
}: ButtonProps) {
  const base =
    "press inline-flex items-center justify-center gap-2 rounded-2xl font-medium select-none disabled:opacity-45 disabled:pointer-events-none";
  const sizes = size === "sm" ? "h-9 px-3 text-[13px]" : "h-12 px-4 text-[15px]";
  const variants: Record<string, string> = {
    primary: "bg-accent-500 text-void-950 shadow-glow hover:bg-accent-400",
    ghost: "border border-white/10 bg-white/[0.03] text-ink-100 hover:bg-white/[0.06]",
    quiet: "text-ink-300 hover:text-ink-100",
    danger: "border border-danger-400/30 bg-danger-400/10 text-danger-400 hover:bg-danger-400/15",
  };
  return (
    <button
      type={type}
      aria-label={ariaLabel}
      aria-busy={loading || undefined}
      disabled={disabled || loading}
      onClick={onClick}
      className={`${base} ${sizes} ${variants[variant]} ${full ? "w-full" : ""} ${className}`}
    >
      {loading ? <SignalLoader /> : children}
    </button>
  );
}

export function SignalLoader({ className = "" }: { className?: string }) {
  return (
    <span className={`hp-loader ${className}`} role="status" aria-label="در حال بارگذاری">
      <i />
      <i />
      <i />
    </span>
  );
}

export function Skeleton({ className = "" }: { className?: string }) {
  return <div className={`skeleton rounded-xl2 ${className}`} aria-hidden="true" />;
}

export function Chip({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: "neutral" | "accent" | "amber" | "danger";
}) {
  const tones: Record<string, string> = {
    neutral: "border-white/10 bg-white/[0.04] text-ink-300",
    accent: "border-accent-500/30 bg-accent-500/10 text-accent-300",
    amber: "border-amberish-400/30 bg-amberish-400/10 text-amberish-400",
    danger: "border-danger-400/30 bg-danger-400/10 text-danger-400",
  };
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] leading-none ${tones[tone]}`}>
      {children}
    </span>
  );
}

export function Progress({ value, className = "" }: { value: number; className?: string }) {
  return (
    <div
      className={`h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06] ${className}`}
      role="progressbar"
      aria-valuenow={Math.round(value)}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <div
        className="h-full rounded-full bg-gradient-to-l from-accent-500 to-accent-300 transition-[width] duration-500"
        style={{ width: `${Math.min(100, Math.max(0, value))}%` }}
      />
    </div>
  );
}

export function EmptyState({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-xl2 border border-dashed border-white/10 px-6 py-10 text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white/[0.04] text-ink-500">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
          <path d="M4 7h16M4 12h10M4 17h7" strokeLinecap="round" />
        </svg>
      </div>
      <p className="text-sm text-ink-100">{title}</p>
      {hint ? <p className="text-xs leading-6 text-ink-500">{hint}</p> : null}
      {action}
    </div>
  );
}

export function Row({
  label,
  value,
  hint,
  onClick,
  chevron,
}: {
  label: string;
  value?: ReactNode;
  hint?: string;
  onClick?: () => void;
  chevron?: boolean;
}) {
  const content = (
    <>
      <span className="flex min-w-0 flex-col gap-1 text-start">
        <span className="text-sm text-ink-100">{label}</span>
        {hint ? <span className="text-xs text-ink-500">{hint}</span> : null}
      </span>
      <span className="flex items-center gap-2 text-sm text-ink-300">
        {value}
        {chevron ? (
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
            <path d="M15 6l-6 6 6 6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        ) : null}
      </span>
    </>
  );
  if (!onClick) {
    return <div className="flex items-center justify-between gap-4 px-4 py-3.5">{content}</div>;
  }
  return (
    <button type="button" onClick={onClick} className="press flex w-full items-center justify-between gap-4 px-4 py-3.5 text-start">
      {content}
    </button>
  );
}

export function Divider() {
  return <div className="mx-4 h-px bg-white/[0.06]" />;
}

/* ---------- toasts ---------- */

type Toast = { id: number; text: string; tone: "ok" | "err" };
type ToastApi = { show: (text: string, tone?: Toast["tone"]) => void };

const ToastContext = createContext<ToastApi | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const seq = useRef(0);

  const show = useCallback((text: string, tone: Toast["tone"] = "ok") => {
    const id = ++seq.current;
    setItems((prev) => [...prev.slice(-2), { id, text, tone }]);
    window.setTimeout(() => setItems((prev) => prev.filter((t) => t.id !== id)), 3200);
  }, []);

  const value = useMemo(() => ({ show }), [show]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 top-0 z-50 flex flex-col items-center gap-2 px-4 pt-[calc(env(safe-area-inset-top,0px)+10px)]">
        {items.map((t) => (
          <div
            key={t.id}
            role="status"
            className={`sheet pointer-events-auto max-w-sm rounded-2xl border px-4 py-2.5 text-[13px] shadow-lift backdrop-blur ${
              t.tone === "ok"
                ? "border-accent-500/25 bg-accent-500/12 text-accent-200"
                : "border-danger-400/25 bg-danger-400/12 text-danger-400"
            }`}
          >
            {t.text}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast outside ToastProvider");
  return ctx;
}

/* ---------- bottom sheet ---------- */

export function Sheet({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
}) {
  const titleId = useId();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    ref.current?.focus();
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center">
      <button
        type="button"
        aria-label="بستن"
        onClick={onClose}
        className="scrim absolute inset-0 bg-void-950/70 backdrop-blur-[2px]"
      />
      <div
        ref={ref}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="sheet relative z-10 w-full max-w-md rounded-t-[26px] border-t border-white/10 bg-void-900 px-4 pb-[calc(env(safe-area-inset-bottom,0px)+16px)] pt-3 shadow-lift"
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/15" />
        <div className="mb-3 flex items-center justify-between">
          <h2 id={titleId} className="text-[15px] font-semibold text-ink-100">
            {title}
          </h2>
          <button type="button" onClick={onClose} className="press rounded-full p-1.5 text-ink-500 hover:text-ink-100" aria-label="بستن">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
            </svg>
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/* ---------- inputs ---------- */

export function Field({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: string;
  error?: string;
  children: ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-xs text-ink-300">{label}</span>
      {children}
      {error ? <span className="text-[11px] text-danger-400">{error}</span> : hint ? <span className="text-[11px] text-ink-700">{hint}</span> : null}
    </label>
  );
}

export const inputClass =
  "h-11 w-full rounded-2xl border border-white/10 bg-void-850 px-3.5 text-sm text-ink-100 placeholder:text-ink-700 focus:border-accent-500/40 focus:outline-none";

export function Segmented<T extends string | number>({
  options,
  value,
  onChange,
  ariaLabel,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  ariaLabel: string;
}) {
  return (
    <div role="radiogroup" aria-label={ariaLabel} className="flex rounded-2xl border border-white/10 bg-void-850 p-1">
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={String(opt.value)}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(opt.value)}
            className={`press h-9 flex-1 rounded-xl text-[13px] transition-colors ${
              active ? "bg-accent-500/15 text-accent-200" : "text-ink-500 hover:text-ink-300"
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

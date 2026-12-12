import React, { useEffect, useRef, useState, type ReactNode } from "react";
import { useI18n } from "../lib/i18n";
import { Icon, type IconName } from "./icons";
import { copyText } from "../lib/api";

export function Card({
  title,
  subtitle,
  actions,
  children,
  className = "",
  peek = false,
  flush = false,
}: {
  title?: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  peek?: boolean;
  flush?: boolean;
}) {
  return (
    <section className={`card ${flush ? "" : peek ? "p-4" : "p-5"} ${className}`}>
      {(title || actions) && (
        <header
          className={`flex flex-wrap items-start justify-between gap-2 ${flush ? "px-5 pt-4 pb-3" : "mb-4"}`}
        >
          <div className="min-w-0">
            {title ? <h2 className="text-[13px] font-semibold tracking-tight text-slate-100">{title}</h2> : null}
            {subtitle ? <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p> : null}
          </div>
          {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
        </header>
      )}
      {children}
    </section>
  );
}

export function Stat({
  label,
  value,
  hint,
  tone = "default",
  icon,
}: {
  label: string;
  value: ReactNode;
  hint?: string;
  tone?: "default" | "good" | "warn" | "danger";
  icon?: IconName;
}) {
  const toneClass =
    tone === "good"
      ? "text-brand-400"
      : tone === "warn"
        ? "text-signal-warn"
        : tone === "danger"
          ? "text-signal-danger"
          : "text-slate-100";
  return (
    <div className="card p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="eyebrow">{label}</span>
        {icon ? <Icon name={icon} size={15} className="text-slate-600" /> : null}
      </div>
      <div className={`mt-2 text-2xl font-semibold leading-none tabular-nums ${toneClass}`}>{value}</div>
      {hint ? <div className="mt-1.5 text-2xs text-slate-500">{hint}</div> : null}
    </div>
  );
}

export function Badge({ state, label }: { state: string; label?: string }) {
  const { t } = useI18n();
  const map: Record<string, string> = {
    active: "bg-brand-500/12 text-brand-300",
    up: "bg-brand-500/12 text-brand-300",
    succeeded: "bg-brand-500/12 text-brand-300",
    running: "bg-signal-info/12 text-signal-info",
    queued: "bg-white/[0.06] text-slate-400",
    inactive: "bg-white/[0.06] text-slate-400",
    down: "bg-signal-warn/12 text-signal-warn",
    degraded: "bg-signal-warn/12 text-signal-warn",
    failed: "bg-signal-danger/12 text-signal-danger",
    error: "bg-signal-danger/12 text-signal-danger",
    cancelled: "bg-white/[0.06] text-slate-400",
    missing: "bg-signal-danger/12 text-signal-danger",
    unknown: "bg-white/[0.05] text-slate-500",
  };
  const tr = t as unknown as (k: string) => string;
  return (
    <span className={`pill ${map[state] ?? "bg-white/[0.05] text-slate-300"}`}>{label ?? (tr(state) || state)}</span>
  );
}

export function StatusDot({ tone }: { tone: "good" | "warn" | "bad" | "idle" }) {
  const color =
    tone === "good"
      ? "bg-brand-400 text-brand-400"
      : tone === "warn"
        ? "bg-signal-warn text-signal-warn"
        : tone === "bad"
          ? "bg-signal-danger text-signal-danger"
          : "bg-slate-600 text-slate-600";
  return (
    <span aria-hidden className="relative inline-flex h-2 w-2">
      <span className={`dot ${color}`} />
      {tone === "good" ? <span className={`absolute inset-0 rounded-full ${color} opacity-30`} /> : null}
    </span>
  );
}

export function Spinner({ small = false }: { small?: boolean }) {
  return (
    <span
      className={`inline-block animate-spin rounded-full border-2 border-white/20 border-t-brand-400 ${small ? "h-3.5 w-3.5" : "h-5 w-5"}`}
      aria-hidden
    />
  );
}

export function Skeleton({ className = "" }: { className?: string }) {
  return <span className={`skeleton block ${className}`} aria-hidden />;
}

/** Loading placeholder that keeps the final layout, so nothing jumps on load. */
export function SkeletonBlock({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-2" role="status" aria-live="polite">
      {Array.from({ length: rows }).map((_, i) => (
        <Skeleton key={i} className={`h-9 ${i === rows - 1 ? "w-2/3" : "w-full"}`} />
      ))}
    </div>
  );
}

export function Empty({
  text,
  action,
  icon = "logs",
}: {
  text?: string;
  action?: ReactNode;
  icon?: IconName;
}) {
  const { t } = useI18n();
  return (
    <div className="flex flex-col items-center gap-3 py-10 text-center">
      <span aria-hidden className="grid h-11 w-11 place-items-center rounded-card border border-white/[0.07] bg-white/[0.02] text-slate-600">
        <Icon name={icon} size={20} />
      </span>
      <p className="max-w-[42ch] text-sm text-slate-400">{text ?? t("empty")}</p>
      {action}
    </div>
  );
}

export function ErrorBox({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const { t } = useI18n();
  return (
    <div
      role="alert"
      className="rounded-card border border-signal-danger/25 bg-signal-danger/[0.07] p-3 text-sm text-[#FFC9CB]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-start gap-2">
          <Icon name="alert" size={16} className="mt-0.5 shrink-0 text-signal-danger" />
          <span className="break-words">{message}</span>
        </span>
        {onRetry ? (
          <button type="button" className="btn-ghost !min-h-0 !py-1 !text-xs" onClick={onRetry}>
            <Icon name="refresh" size={13} />
            {t("retry")}
          </button>
        ) : null}
      </div>
    </div>
  );
}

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
    <label className="block">
      <span className="label">{label}</span>
      {children}
      {hint ? <span className="mt-1 block text-2xs text-slate-500">{hint}</span> : null}
      {error ? (
        <span className="mt-1 flex items-center gap-1 text-2xs text-signal-danger">
          <Icon name="alert" size={12} />
          {error}
        </span>
      ) : null}
    </label>
  );
}

const FOCUSABLE = 'button:not([disabled]),[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

export function Modal({
  open,
  title,
  onClose,
  children,
  footer,
  wide = false,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  const { t } = useI18n();
  const boxRef = useRef<HTMLDivElement | null>(null);
  const restoreRef = useRef<Element | null>(null);
  // Keep the latest onClose in a ref: parents pass a fresh closure on every
  // render, and an effect depending on it would re-run on each keystroke and
  // steal focus out of the field being typed in.
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const box = boxRef.current;
    if (!box) return;
    restoreRef.current = document.activeElement;
    const target =
      box.querySelector<HTMLElement>("input:not([disabled]),textarea:not([disabled]),select:not([disabled])") ??
      box.querySelector<HTMLElement>(FOCUSABLE);
    target?.focus();

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        closeRef.current();
        return;
      }
      if (e.key !== "Tab" || !box) return;
      const items = Array.from(box.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null);
      if (!items.length) return;
      const firstEl = items[0]!;
      const lastEl = items[items.length - 1]!;
      if (e.shiftKey && document.activeElement === firstEl) {
        e.preventDefault();
        lastEl.focus();
      } else if (!e.shiftKey && document.activeElement === lastEl) {
        e.preventDefault();
        firstEl.focus();
      }
    };
    document.addEventListener("keydown", onKey, true);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.body.style.overflow = previous;
      const restore = restoreRef.current as HTMLElement | null;
      restoreRef.current = null;
      if (restore && document.contains(restore)) restore.focus?.();
    };
  }, [open]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/65 p-0 backdrop-blur-sm sm:items-center sm:p-6">
      <button type="button" className="absolute inset-0 cursor-default" aria-label={t("close")} onClick={onClose} tabIndex={-1} />
      <div
        ref={boxRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`card relative max-h-[92vh] w-full animate-rise overflow-y-auto rounded-b-none p-5 shadow-lift sm:rounded-card ${
          wide ? "sm:max-w-3xl" : "sm:max-w-lg"
        }`}
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <h3 className="text-sm font-semibold text-slate-100">{title}</h3>
          <button type="button" className="btn-icon !h-8 !w-8" onClick={onClose} aria-label={t("close")}>
            <Icon name="close" size={15} />
          </button>
        </div>
        {children}
        {footer ? <div className="mt-5 flex flex-wrap justify-end gap-2">{footer}</div> : null}
      </div>
    </div>
  );
}

export function Confirm({
  open,
  title,
  message,
  onCancel,
  onConfirm,
  busy = false,
}: {
  open: boolean;
  title: string;
  message: string;
  onCancel: () => void;
  onConfirm: () => void;
  busy?: boolean;
}) {
  const { t } = useI18n();
  return (
    <Modal
      open={open}
      title={title}
      onClose={onCancel}
      footer={
        <>
          <button type="button" className="btn-ghost" onClick={onCancel}>
            {t("cancel")}
          </button>
          <button type="button" className="btn-danger" onClick={onConfirm} disabled={busy}>
            {busy ? <Spinner small /> : <Icon name="trash" size={15} />}
            {t("delete")}
          </button>
        </>
      }
    >
      <p className="text-sm leading-relaxed text-slate-300">{message}</p>
    </Modal>
  );
}

export function CopyButton({ value, label }: { value: string; label?: string }) {
  const { t } = useI18n();
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  return (
    <button
      type="button"
      className="btn-ghost !min-h-0 !px-2 !py-1 !text-xs"
      onClick={async () => {
        const ok = await copyText(value);
        setState(ok ? "done" : "failed");
        setTimeout(() => setState("idle"), 1600);
      }}
      aria-live="polite"
    >
      <Icon name={state === "done" ? "check" : "copy"} size={13} />
      {state === "done" ? t("copied") : state === "failed" ? t("copy_failed") : (label ?? t("copy"))}
    </button>
  );
}

export function Tabs<T extends string>({
  value,
  onChange,
  items,
}: {
  value: T;
  onChange: (v: T) => void;
  items: Array<{ value: T; label: string }>;
}) {
  return (
    <div role="tablist" className="inline-flex rounded-control border border-white/[0.07] bg-ink-900/60 p-0.5">
      {items.map((it) => (
        <button
          key={it.value}
          type="button"
          role="tab"
          aria-selected={value === it.value}
          onClick={() => onChange(it.value)}
          className={`rounded-[6px] px-3 py-1.5 text-xs font-medium transition-colors ${
            value === it.value ? "bg-white/[0.08] text-slate-100" : "text-slate-400 hover:text-slate-200"
          }`}
        >
          {it.label}
        </button>
      ))}
    </div>
  );
}

export function Bars({ values }: { values: number[] }) {
  const max = Math.max(1, ...values);
  return (
    <div className="flex h-16 items-end gap-1">
      {values.map((v, i) => (
        <div
          key={i}
          className="flex-1 rounded-t-[2px] bg-brand-500/45"
          style={{ height: `${Math.max(3, (v / max) * 100)}%` }}
          title={String(v)}
        />
      ))}
    </div>
  );
}

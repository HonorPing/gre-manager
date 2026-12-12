import { useEffect, useRef, useState } from "react";
import { useI18n } from "../lib/i18n";
import type { JobController } from "../lib/hooks";
import { Icon } from "./icons";
import { CopyButton, Spinner, StatusDot } from "./ui";

function fmtElapsed(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(s / 60);
  return m ? `${m}m ${String(s % 60).padStart(2, "0")}s` : `${s}s`;
}

/**
 * One live strip for whatever the CLI is doing: it streams the job output, can
 * stop the process, and keeps the log readable on a phone.
 */
export function JobDrawer({ jobs }: { jobs: JobController }) {
  const { t } = useI18n();
  const active = jobs.active;
  const [follow, setFollow] = useState(true);
  const [open, setOpen] = useState(true);
  const [now, setNow] = useState(() => Date.now());
  const logRef = useRef<HTMLPreElement | null>(null);
  const boxRef = useRef<HTMLElement | null>(null);

  const running = Boolean(active && (active.run.job.status === "running" || active.run.job.status === "queued"));

  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [running]);

  useEffect(() => {
    if (!active) return;
    setFollow(true);
    setOpen(true);
  }, [active?.run.job.id]);

  // The log now lives at the end of the page rather than floating over it, so a
  // run started from a long page would otherwise be off-screen.
  useEffect(() => {
    if (!active) return;
    const el = boxRef.current;
    if (el) el.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [active?.run.job.id]);

  useEffect(() => {
    const el = logRef.current;
    if (el && follow) el.scrollTop = el.scrollHeight;
  }, [active?.run.lines.length, follow]);

  if (!active) {
    if (!jobs.error) return null;
    return (
      <section
        role="alert"
        className="card mt-4 flex items-start gap-2 border border-signal-danger/40 bg-[#1B1114] px-4 py-2.5 text-sm text-[#FFC9CB]"
      >
        <Icon name="alert" size={15} className="mt-0.5 shrink-0 text-signal-danger" />
        <span className="min-w-0 flex-1 break-words">{jobs.error}</span>
        <button type="button" className="btn-ghost !min-h-0 !py-1 !text-xs" onClick={jobs.dismissError}>
          {t("close")}
        </button>
      </section>
    );
  }

  const { job, lines } = active.run;
  const tone =
    job.status === "succeeded"
      ? "good"
      : job.status === "failed"
        ? "bad"
        : job.status === "cancelled"
          ? "warn"
          : "run";
  const label =
    job.status === "succeeded"
      ? t("job_done")
      : job.status === "failed"
        ? t("job_failed")
        : job.status === "cancelled"
          ? t("job_cancelled")
          : job.status === "queued"
            ? t("job_queued")
            : t("job_running");
  const border =
    tone === "good"
      ? "border-s-brand-500/60"
      : tone === "bad"
        ? "border-s-signal-danger/60"
        : tone === "warn"
          ? "border-s-signal-warn/60"
          : "border-s-brand-500/60";
  const elapsed = job.finished_at ? job.finished_at - job.created_at : now - job.created_at;

  return (
    <aside
      ref={boxRef}
      className={`card mt-4 scroll-mt-24 border-s-2 px-3 py-2.5 sm:px-4 ${border}`}
      aria-label={t("job_queue")}
    >
      <div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
          <span className="flex min-w-0 items-center gap-2">
            {running ? <Spinner small /> : <StatusDot tone={tone === "run" ? "warn" : tone} />}
            <span className="truncate text-sm font-medium text-slate-100">{active.label}</span>
            <span className="pill bg-white/[0.06] text-slate-300">{label}</span>
            <span className="hidden text-2xs text-slate-500 sm:inline">
              {t("elapsed")} <span className="mono tabular-nums">{fmtElapsed(elapsed)}</span>
            </span>
            {job.exit_code !== null ? <span className="mono text-2xs text-slate-500">exit {job.exit_code}</span> : null}
          </span>

          <span className="ms-auto flex items-center gap-1.5">
            {job.result?.url ? (
              <span className="hidden items-center gap-1 sm:flex">
                <code className="mono max-w-[30ch] truncate rounded-control bg-white/[0.05] px-2 py-1 text-2xs text-brand-300" dir="ltr">
                  {String(job.result.url)}
                </code>
                <CopyButton value={String(job.result.url)} />
              </span>
            ) : null}
            {running ? (
              <button type="button" className="btn-danger !min-h-0 !py-1 !text-xs" onClick={() => void jobs.stop()}>
                <Icon name="stop" size={13} />
                {t("stop")}
              </button>
            ) : null}
            <button
              type="button"
              className="btn-quiet !min-h-0 !px-2 !py-1 !text-xs"
              onClick={() => setOpen((v) => !v)}
              aria-expanded={open}
            >
              <Icon name={open ? "close" : "expand"} size={13} />
              <span className="hidden sm:inline">{open ? t("collapse") : t("expand")}</span>
            </button>
            <button type="button" className="btn-quiet !min-h-0 !px-2 !py-1 !text-xs" onClick={jobs.close}>
              <Icon name="close" size={14} />
              <span className="sr-only">{t("close")}</span>
            </button>
          </span>
        </div>

        {job.error ? (
          <p className="mt-1.5 flex items-start gap-1.5 text-xs text-[#FFC9CB]" role="alert">
            <Icon name="alert" size={13} className="mt-0.5 shrink-0" />
            <span className="break-words">{job.error}</span>
          </p>
        ) : null}

        <pre
          ref={logRef}
          dir="ltr"
          role="log"
          aria-live="polite"
          aria-label={t("output")}
          className={`mono mt-2 overflow-auto whitespace-pre-wrap break-words rounded-control bg-black/45 p-2 text-[11.5px] leading-relaxed text-slate-300 ${
            open ? "max-h-[46vh]" : "max-h-24"
          }`}
        >
          {lines.length ? lines.join("\n") : "…"}
        </pre>

        <div className="mt-1.5 flex items-center justify-between gap-2">
          <label className="flex cursor-pointer items-center gap-1.5 text-2xs text-slate-500">
            <input
              type="checkbox"
              checked={follow}
              onChange={(e) => setFollow(e.target.checked)}
              className="h-3.5 w-3.5 accent-brand-500"
            />
            {t("autoscroll")}
          </label>
          <span className="mono text-2xs tabular-nums text-slate-600">
            {lines.length} {t("output")}
          </span>
        </div>
      </div>
    </aside>
  );
}

import { useEffect, useRef, useState } from "react";
import { api, type Job } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useAsync, type JobController } from "../lib/hooks";
import { Card, Empty, ErrorBox, Spinner } from "../components/ui";

/**
 * The last job started from this page. Kept outside the component so the
 * output is still there after navigating away and back, and so a run started
 * elsewhere is never shown as this page's result.
 */
let lastStarted: { id: string; label: string } | null = null;

export function DiagnosticsPage({ jobs }: { jobs: JobController }) {
  const { t } = useI18n();
  const tunnels = useAsync(() => api.get<Array<{ name: string; live: { service: string; iface: string } }>>("/api/tunnels"), []);
  const panels = useAsync(() => api.get<Array<{ name: string }>>("/api/panels"), []);
  const [out, setOut] = useState<{ title: string; text: string } | null>(null);
  const [starting, setStarting] = useState<string | null>(lastStarted?.label ?? null);
  const [error, setError] = useState<string | null>(null);
  const [mineId, setMineId] = useState<string | null>(lastStarted?.id ?? null);
  const outRef = useRef<HTMLDivElement | null>(null);

  const active = jobs.active && jobs.active.run.job.id === mineId ? jobs.active : null;
  const running = active && ["queued", "running"].includes(active.run.job.status) ? active : null;

  const view = running
    ? { title: running.label, text: running.run.lines.join("\n"), live: true }
    : out
      ? { ...out, live: false }
      : starting
        ? { title: starting, text: "", live: true }
        : null;

  // Bring the output into view when a run starts, so the result appears where
  // the button was pressed instead of somewhere below the fold.
  useEffect(() => {
    if (!starting && !running) return;
    outRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [starting, running?.run.job.id]);

  // Coming back to this page after a run finished: restore its output.
  useEffect(() => {
    const last = lastStarted;
    if (!last) return;
    if (jobs.active?.run.job.id === last.id && ["queued", "running"].includes(jobs.active.run.job.status)) return;
    void api
      .get<Job>(`/api/jobs/${last.id}`)
      .then((job) => {
        setStarting(null);
        setOut({ title: last.label, text: String(job.result?.tail ?? job.error ?? "") });
      })
      .catch(() => setStarting(null));
    // Runs once per mount; later runs are handled by run().
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const run = (label: string, req: Promise<{ job: Job }>) => {
    setError(null);
    setOut(null);
    setStarting(label);
    void jobs
      .start(label, req, (job) => {
        setStarting(null);
        setOut({ title: label, text: String(job.result?.tail ?? job.error ?? "") });
      })
      .then((job) => {
        if (!job) return;
        lastStarted = { id: job.id, label };
        setMineId(job.id);
      })
      .catch((e: unknown) => {
        setStarting(null);
        setError((e as Error).message);
      });
  };

  return (
    <div className="space-y-4">
      <h1 className="text-lg font-semibold text-slate-100">{t("nav_diagnostics")}</h1>
      {error ? <ErrorBox message={error} /> : null}

      <Card
        title={t("diag_system")}
        actions={
          <button
            type="button"
            className="btn-primary !text-xs"
            onClick={() => run(t("diag_system"), api.post("/api/diagnostics/system"))}
          >
            {t("start")}
          </button>
        }
      >
        <p className="text-xs text-slate-400">
          وضعیت کلی سرویس‌ها، GRE، فایروال و پنل‌ها را با همان دستور <code className="mono">gre-manager status</code> گزارش می‌کند.
        </p>
      </Card>

      <Card
        title={t("nav_tunnels")}
        actions={
          <button
            type="button"
            className="btn-ghost !text-xs"
            onClick={() => run(t("diag_all_tunnels"), api.post("/api/diagnostics/tunnels"))}
          >
            {t("diag_all_tunnels")}
          </button>
        }
      >
        {tunnels.loading ? (
          <Spinner />
        ) : !tunnels.data?.length ? (
          <Empty />
        ) : (
          <ul className="divide-y divide-white/5">
            {tunnels.data.map((tn) => (
              <li key={tn.name} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <div>
                  <span className="mono text-sm text-slate-100">{tn.name}</span>
                  <span className="ms-2 text-[11px] text-slate-500">
                    {tn.live.service} · {tn.live.iface}
                  </span>
                </div>
                <button
                  type="button"
                  className="btn-ghost !px-2 !py-1 !text-[11px]"
                  onClick={() => run(`${t("diagnostics")}: ${tn.name}`, api.post(`/api/diagnostics/tunnel/${tn.name}`))}
                >
                  {t("diagnostics")}
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title={t("nav_panels")}>
        {panels.loading ? (
          <Spinner />
        ) : !panels.data?.length ? (
          <Empty />
        ) : (
          <ul className="divide-y divide-white/5">
            {panels.data.map((p) => (
              <li key={p.name} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <span className="mono text-sm text-slate-100">{p.name}</span>
                <button
                  type="button"
                  className="btn-ghost !px-2 !py-1 !text-[11px]"
                  onClick={() => run(`${t("diag_panel")}: ${p.name}`, api.post(`/api/diagnostics/panel/${p.name}`))}
                >
                  {t("diagnostics")}
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <div ref={outRef} className="scroll-mt-24">
        <Card
          title={view ? `${t("output")} — ${view.title}` : t("output")}
          actions={
            view?.live ? (
              <button type="button" className="btn-ghost !text-xs" onClick={() => void jobs.stop()}>
                {t("stop")}
              </button>
            ) : null
          }
        >
          {!view ? (
            <Empty />
          ) : (
            <>
              {view.live ? (
                <div className="mb-2 flex items-center gap-2 text-xs text-slate-400">
                  <Spinner />
                  <span>{t("job_running")}</span>
                </div>
              ) : null}
              <pre
                dir="ltr"
                className="mono max-h-96 overflow-auto whitespace-pre-wrap rounded-xl bg-black/40 p-3 text-[11.5px] text-slate-300"
              >
                {view.text || (view.live ? t("loading") : "—")}
              </pre>
            </>
          )}
        </Card>
      </div>
    </div>
  );
}

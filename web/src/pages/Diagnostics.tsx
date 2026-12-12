import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useAsync, type JobController } from "../lib/hooks";
import { Card, Empty, ErrorBox, Spinner } from "../components/ui";

export function DiagnosticsPage({ jobs }: { jobs: JobController }) {
  const { t } = useI18n();
  const tunnels = useAsync(() => api.get<Array<{ name: string; live: { service: string; iface: string } }>>("/api/tunnels"), []);
  const panels = useAsync(() => api.get<Array<{ name: string }>>("/api/panels"), []);
  const [out, setOut] = useState<{ title: string; text: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const last = jobs.history[0];
  useEffect(() => {
    if (!last || !["succeeded", "failed"].includes(last.status)) return;
    void api
      .get<{ result?: { tail?: string }; error: string | null }>(`/api/jobs/${last.id}`)
      .then((job) => setOut({ title: last.label, text: job.result?.tail ?? job.error ?? "" }))
      .catch(() => undefined);
  }, [last]);

  const run = async (label: string, req: Promise<{ job: { id: string } }>) => {
    setError(null);
    try {
      await jobs.start(label, req as Promise<{ job: never }>);
    } catch (e) {
      setError((e as Error).message);
    }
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
            onClick={() => void run(t("diag_system"), api.post("/api/diagnostics/system"))}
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
            onClick={() => void run(t("diag_all_tunnels"), api.post("/api/diagnostics/tunnels"))}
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
                  onClick={() => void run(`${t("diagnostics")}: ${tn.name}`, api.post(`/api/diagnostics/tunnel/${tn.name}`))}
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
                  onClick={() => void run(`${t("diag_panel")}: ${p.name}`, api.post(`/api/diagnostics/panel/${p.name}`))}
                >
                  {t("diagnostics")}
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title={out ? `${t("output")} — ${out.title}` : t("output")}>
        {out ? (
          <pre dir="ltr" className="mono max-h-96 overflow-auto whitespace-pre-wrap rounded-xl bg-black/40 p-3 text-[11.5px] text-slate-300">
            {out.text}
          </pre>
        ) : (
          <Empty />
        )}
      </Card>
    </div>
  );
}

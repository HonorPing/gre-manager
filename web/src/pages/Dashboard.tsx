import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useAsync, useInterval, type JobController } from "../lib/hooks";
import { Card, Empty, ErrorBox, Skeleton, Stat, StatusDot } from "../components/ui";
import { Icon } from "../components/icons";

interface Overview {
  counts: {
    tunnels: number;
    tunnels_up: number;
    servers: number;
    servers_iran: number;
    servers_foreign: number;
    panels: number;
    panels_by_role: { iran: number; foreign: number };
    inbounds: number;
    vless: number;
    outbounds: number;
    mappings: number;
  };
  tunnels: Array<{ name: string; interface: string; remote: string; service: string; iface: string }>;
  config: Record<string, unknown>;
  host: { hostname: string; uptime_s: number; kernel: string };
}

interface WebStatus {
  version: string;
  cli_version: string;
  listen: string;
  loopback_only: boolean;
  uptime_s: number;
  jobs: { queued: number; running: number; failed24h: number; succeeded24h: number };
}

function uptime(sec: number): string {
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  return `${m}m`;
}

function useAgo() {
  const { t } = useI18n();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 10_000);
    return () => clearInterval(id);
  }, []);
  return (at: number | null) => {
    if (!at) return "—";
    const s = Math.max(0, Math.round((now - at) / 1000));
    if (s < 5) return t("time_just_now");
    if (s < 60) return `${s} ${t("seconds_ago")}`;
    const m = Math.round(s / 60);
    if (m < 60) return `${m} ${t("minutes_ago")}`;
    return `${Math.floor(m / 60)}h ${m % 60}m`;
  };
}

/** A single quiet row of live facts: is the core reachable, how stale is the
 * view, and what is the queue doing right now. */
function StatusBand({
  status,
  latency,
  syncedAt,
  onRefresh,
}: {
  status: { data: WebStatus | null; error: string | null; loading: boolean; reload: () => void };
  latency: number | null;
  syncedAt: number | null;
  onRefresh: () => void;
}) {
  const { t } = useI18n();
  const ago = useAgo();
  const down = Boolean(status.error);
  const jobs = status.data?.jobs;
  const pending = jobs ? jobs.queued + jobs.running : 0;
  const stats: Array<{ label: string; value: ReactNode; tone: "good" | "warn" | "bad" | "idle" }> = [
    {
      label: t("core_connection"),
      tone: down ? "bad" : status.data ? "good" : "idle",
      value: down ? (
        <span className="text-signal-danger">{t("offline")}</span>
      ) : status.data ? (
        <span className="flex items-baseline gap-1.5">
          {t("live")}
          {latency !== null ? <span className="mono text-2xs text-slate-500">{latency}ms</span> : null}
        </span>
      ) : (
        <span className="text-slate-500">…</span>
      ),
    },
    { label: t("last_sync"), tone: "idle", value: <span className="mono tabular-nums">{ago(syncedAt)}</span> },
    {
      label: t("pending_jobs"),
      tone: pending ? "warn" : "idle",
      value: pending ? (
        <span className="tabular-nums">
          {pending}
          <span className="ms-1.5 text-2xs text-slate-500">
            ({jobs!.running} {t("job_running")} · {jobs!.queued} {t("job_queued")})
          </span>
        </span>
      ) : (
        <span className="text-slate-500">{t("no_pending_jobs")}</span>
      ),
    },
  ];

  return (
    <div className="card grid grid-cols-2 divide-y divide-white/[0.07] sm:grid-cols-4 sm:divide-y-0 sm:divide-x sm:divide-x-reverse">
      {stats.map((s) => (
        <div key={s.label} className="px-4 py-3">
          <div className="eyebrow flex items-center gap-1.5">
            <StatusDot tone={s.tone} />
            {s.label}
          </div>
          <div className="mt-1 text-sm font-medium text-slate-100">{s.value}</div>
        </div>
      ))}
      <div className="flex items-center justify-end px-3 py-2">
        <button type="button" className="btn-icon" onClick={onRefresh} aria-label={t("refresh")} title={t("refresh")}>
          <Icon name="refresh" size={16} />
        </button>
      </div>
    </div>
  );
}

export function DashboardPage({ jobs }: { jobs: JobController }) {
  const { t } = useI18n();
  const overview = useAsync(() => api.get<Overview>("/api/overview"), []);
  const status = useAsync(() => api.get<WebStatus>("/api/web/status"), []);
  const info = useAsync(
    () =>
      api.get<{
        cli_version: string;
        web_version: string;
        kernel: string;
        ip_forward: string | null;
        listen: string;
        hostname: string;
      }>("/api/system/info"),
    [],
  );

  useInterval(() => {
    status.reload();
    overview.reload();
  }, 20_000);

  const [latency, setLatency] = useState<number | null>(null);
  const [syncedAt, setSyncedAt] = useState<number | null>(null);
  const startedRef = useRef<number>(0);

  useEffect(() => {
    if (status.data) setLatency(status.data ? Date.now() - startedRef.current : null);
  }, [status.data]);

  useEffect(() => {
    startedRef.current = Date.now();
  }, [status.loading]);

  useEffect(() => {
    if (!overview.loading && !overview.error && overview.data) setSyncedAt(Date.now());
  }, [overview.loading, overview.error, overview.data]);

  const refreshAll = () => {
    startedRef.current = Date.now();
    overview.reload();
    status.reload();
    info.reload();
  };

  if (overview.loading && !overview.data) {
    return (
      <div className="space-y-5">
        <div className="space-y-2">
          <Skeleton className="h-3 w-28" />
          <Skeleton className="h-8 w-64" />
          <Skeleton className="h-3.5 w-80 max-w-full" />
        </div>
        <Skeleton className="h-[76px] w-full" />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-[92px]" />
          ))}
        </div>
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  if (overview.error) return <ErrorBox message={overview.error} onRetry={refreshAll} />;

  const data = overview.data!;
  const up = data.counts.tunnels_up;
  const total = data.counts.tunnels;
  const ratio = total ? Math.round((up / total) * 100) : 0;
  const broken = data.tunnels.filter((tn) => tn.iface === "down" || tn.service === "down" || tn.service === "failed").length;

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="eyebrow">{t("status_live")}</p>
          <h1 className="mt-1 text-2xl font-semibold leading-tight text-slate-100 sm:text-[26px]">
            {total ? t("headline_all_tunnels") : t("no_tunnels")}
          </h1>
          <p className="mt-1 max-w-[62ch] text-sm text-slate-400">
            {total ? (
              <>
                <span className="tabular-nums">
                  {up}/{total}
                </span>{" "}
                {t("tunnels_up")} ·{" "}
                <span className="tabular-nums">
                  {data.counts.panels_by_role.iran}/{data.counts.panels_by_role.foreign}
                </span>{" "}
                {t("nav_panels")} ·{" "}
                <span className="tabular-nums">{data.counts.inbounds}</span> {t("inbounds_count")}
                {broken ? <span className="text-signal-warn"> · {broken} {t("tunnels_degraded")}</span> : null}
              </>
            ) : (
              t("no_tunnels")
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="btn-ghost"
            onClick={() => jobs.start(t("diag_all_tunnels"), api.post<{ job: never }>("/api/diagnostics/tunnels"), refreshAll)}
          >
            <Icon name="diagnostics" size={16} />
            {t("diag_all_tunnels")}
          </button>
          <Link to="/tunnels?new=1" className="btn-primary">
            <Icon name="plus" size={16} />
            {t("new_tunnel")}
          </Link>
        </div>
      </header>

      <StatusBand status={status} latency={latency} syncedAt={syncedAt} onRefresh={refreshAll} />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label={t("tunnels_up")} value={`${up} / ${total}`} hint={`${ratio}%`} icon="tunnel" tone={total && broken ? "warn" : "default"} />
        <Stat
          label={t("panels_count")}
          value={data.counts.panels}
          hint={`${data.counts.panels_by_role.iran} ${t("panels_iran")} · ${data.counts.panels_by_role.foreign} ${t("panels_foreign")}`}
          icon="panel"
        />
        <Stat label={t("inbounds_count")} value={data.counts.inbounds} hint={`${data.counts.vless} VLESS`} icon="inbound" />
        <Stat label={t("mappings_count")} value={data.counts.mappings} icon="mapping" />
        <Stat
          label={t("servers_count")}
          value={data.counts.servers}
          hint={`${data.counts.servers_iran} ${t("server_role_iran")} · ${data.counts.servers_foreign} ${t("server_role_foreign")}`}
          icon="server"
        />
      </div>

      <Card
        title={t("nav_tunnels")}
        subtitle={t("tunnels_status_hint")}
        flush
        actions={
          <Link to="/tunnels" className="btn-quiet !text-xs">
            {t("all")}
            <Icon name="chevron" size={13} className="rtl:rotate-180" />
          </Link>
        }
      >
        {data.tunnels.length === 0 ? (
          <Empty
            text={t("no_tunnels")}
            icon="tunnel"
            action={
              <Link to="/tunnels?new=1" className="btn-primary">
                <Icon name="plus" size={15} />
                {t("new_tunnel")}
              </Link>
            }
          />
        ) : (
          <>
          <div className="table-wrap hidden border-t border-white/[0.07] sm:block">
            <table className="tbl table-fixed min-w-[720px]">
              <colgroup>
                <col className="w-[24%]" />
                <col className="w-[18%]" />
                <col className="w-[22%]" />
                <col className="w-[13%]" />
                <col className="w-[11%]" />
                <col className="w-[12%]" />
              </colgroup>
              <thead>
                <tr>
                  <th>{t("name")}</th>
                  <th>{t("interface")}</th>
                  <th>{t("remote_ip")}</th>
                  <th>{t("service")}</th>
                  <th>{t("iface_state")}</th>
                  <th className="text-end">{t("actions")}</th>
                </tr>
              </thead>
              <tbody>
                {data.tunnels.map((tn) => {
                  const serviceBad = tn.service !== "active";
                  const ifaceBad = tn.iface !== "up";
                  return (
                    <tr key={tn.name}>
                      <td className="truncate font-medium text-slate-100">{tn.name}</td>
                      <td className="mono truncate text-slate-400">{tn.interface}</td>
                      <td className="mono truncate text-slate-300" dir="ltr">
                        {tn.remote}
                      </td>
                      <td>
                        <span
                          className={`inline-flex items-center gap-1.5 text-xs ${serviceBad ? "text-signal-warn" : "text-slate-400"}`}
                        >
                          <StatusDot tone={serviceBad ? "warn" : "good"} />
                          {tn.service}
                        </span>
                      </td>
                      <td>
                        <span
                          className={`inline-flex items-center gap-1.5 text-xs ${ifaceBad ? "text-signal-danger" : "text-slate-400"}`}
                        >
                          <StatusDot tone={ifaceBad ? "bad" : "good"} />
                          {tn.iface}
                        </span>
                      </td>
                      <td>
                        <div className="flex justify-end gap-1">
                          <button
                            type="button"
                            className="btn-icon !h-8 !w-8"
                            title={t("test")}
                            aria-label={`${t("test")}: ${tn.name}`}
                            onClick={() => void jobs.start(`${t("test")}: ${tn.name}`, api.post(`/api/tunnels/${tn.name}/test`), refreshAll)}
                          >
                            <Icon name="diagnostics" size={15} />
                          </button>
                          <button
                            type="button"
                            className="btn-icon !h-8 !w-8"
                            title={t("restart")}
                            aria-label={`${t("restart")}: ${tn.name}`}
                            onClick={() => void jobs.start(`${t("restart")}: ${tn.name}`, api.post(`/api/tunnels/${tn.name}/restart`), refreshAll)}
                          >
                            <Icon name="refresh" size={15} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <ul className="divide-y divide-white/[0.06] border-t border-white/[0.07] sm:hidden">
            {data.tunnels.map((tn) => {
              const serviceBad = tn.service !== "active";
              const ifaceBad = tn.iface !== "up";
              return (
                <li key={tn.name} className="p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-slate-100">{tn.name}</p>
                      <p className="mono mt-0.5 text-2xs text-slate-500" dir="ltr">
                        {tn.remote}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2 text-2xs">
                      <span className={`inline-flex items-center gap-1 ${serviceBad ? "text-signal-warn" : "text-slate-400"}`}>
                        <StatusDot tone={serviceBad ? "warn" : "good"} />
                        {tn.service}
                      </span>
                      <span className={`inline-flex items-center gap-1 ${ifaceBad ? "text-signal-danger" : "text-slate-400"}`}>
                        <StatusDot tone={ifaceBad ? "bad" : "good"} />
                        {tn.iface}
                      </span>
                    </div>
                  </div>
                  <div className="mt-2 flex justify-end gap-1">
                    <button
                      type="button"
                      className="btn-icon !h-8 !w-8"
                      aria-label={`${t("test")}: ${tn.name}`}
                      onClick={() => void jobs.start(`${t("test")}: ${tn.name}`, api.post(`/api/tunnels/${tn.name}/test`), refreshAll)}
                    >
                      <Icon name="diagnostics" size={15} />
                    </button>
                    <button
                      type="button"
                      className="btn-icon !h-8 !w-8"
                      aria-label={`${t("restart")}: ${tn.name}`}
                      onClick={() => void jobs.start(`${t("restart")}: ${tn.name}`, api.post(`/api/tunnels/${tn.name}/restart`), refreshAll)}
                    >
                      <Icon name="refresh" size={15} />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
          </>
        )}
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card
          title={t("host_info")}
          actions={
            <button type="button" className="btn-quiet !text-xs" onClick={info.reload} aria-label={t("refresh")}>
              <Icon name="refresh" size={14} />
            </button>
          }
        >
          {info.loading && !info.data ? (
            <div className="space-y-2">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-6" />
              ))}
            </div>
          ) : info.error ? (
            <ErrorBox message={info.error} onRetry={info.reload} />
          ) : (
            <dl className="divide-y divide-white/[0.05] text-sm">
              {[
                [t("host_name"), info.data!.hostname],
                [t("uptime"), uptime(data.host.uptime_s)],
                [t("kernel"), info.data!.kernel],
                [t("listen"), info.data!.listen],
                [t("ip_forward"), info.data!.ip_forward ?? "—"],
              ].map(([k, v]) => (
                <div key={k} className="flex items-baseline justify-between gap-3 py-2 first:pt-0 last:pb-0">
                  <dt className="text-xs text-slate-500">{k}</dt>
                  <dd className="mono truncate text-slate-200" dir="ltr">
                    {v}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </Card>

        <Card title={t("system_section")} subtitle={`${t("cli_version")} ${info.data?.cli_version ?? "—"} · ${t("web_version")} ${info.data?.web_version ?? "—"}`}>
          <dl className="grid grid-cols-2 gap-x-4 divide-white/[0.05] text-sm">
            {[
              [t("subnet"), String(data.config.range ?? "—")],
              [t("mtu"), String(data.config.mtu ?? "—")],
              [t("ttl"), String(data.config.ttl ?? "—")],
              ["Backup keep", String(data.config.backup_keep ?? "—")],
            ].map(([k, v]) => (
              <div key={k} className="flex items-baseline justify-between gap-2 border-b border-white/[0.05] py-2">
                <dt className="text-xs text-slate-500">{k}</dt>
                <dd className="mono tabular-nums text-slate-200">{v}</dd>
              </div>
            ))}
          </dl>
        </Card>
      </div>
    </div>
  );
}

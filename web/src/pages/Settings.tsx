import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useAsync, type JobController } from "../lib/hooks";
import { Card, ErrorBox, Field, Spinner } from "../components/ui";

interface Values {
  range: string;
  mtu: number;
  ttl: number;
  ping_count: number;
  backup_keep: number;
  log_level: string;
  install_source: string;
  forward_strategy: string;
}

interface WebStatus {
  version: string;
  cli_version: string;
  listen: string;
  public_url: string | null;
  loopback_only: boolean;
  jobs: { queued: number; running: number; failed24h: number; succeeded24h: number };
  paths: { etc: string; web: string; audit: string };
}

interface SessionRow {
  id: string;
  current: boolean;
  created_at: string;
  last_seen: string;
  ip: string;
  client: string;
}

interface VersionReport {
  installed: string | null;
  latest: string | null;
  check: "ok" | "failed";
  check_error: string | null;
  checked_at: number | null;
  update_available: boolean;
  status: "up_to_date" | "update_available" | "mismatch" | "check_failed" | "update_failed" | "unknown";
  components: Array<{ key: string; version: string | null; detail?: string | null }>;
  mismatch: boolean;
  build: { id: string | null; commit: string | null; built_at: string | null };
  last_update: { result: string; from: string | null; to: string | null; at: string | null; reason: string | null } | null;
  release: { tag: string; url: string | null; notes: string | null } | null;
}

export function SettingsPage({ jobs }: { jobs: JobController }) {
  const { t } = useI18n();
  const settings = useAsync(() => api.get<{ values: Values }>("/api/settings"), []);
  const status = useAsync(() => api.get<WebStatus>("/api/web/status"), []);
  const sessions = useAsync(() => api.get<SessionRow[]>("/api/auth/sessions"), []);
  const version = useAsync(() => api.get<VersionReport>("/api/version"), []);
  const [checking, setChecking] = useState(false);
  const [form, setForm] = useState<Partial<Values>>({});
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pw, setPw] = useState({ current: "", password: "", confirm: "" });
  const [pwMsg, setPwMsg] = useState<string | null>(null);

  useEffect(() => {
    if (settings.data) setForm(settings.data.values);
  }, [settings.data]);

  const save = async () => {
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const base = settings.data!.values;
      const patch: Record<string, unknown> = {};
      for (const key of Object.keys(base) as Array<keyof Values>) {
        const next = form[key];
        if (next !== undefined && String(next) !== String(base[key])) {
          patch[key] = typeof base[key] === "number" ? Number(next) : next;
        }
      }
      if (!Object.keys(patch).length) {
        setSaved(true);
        return;
      }
      await api.patch("/api/settings", patch);
      setSaved(true);
      settings.reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const changePassword = async () => {
    setPwMsg(null);
    if (pw.password !== pw.confirm) {
      setPwMsg(t("password_mismatch"));
      return;
    }
    try {
      await api.post("/api/auth/password", { current: pw.current, password: pw.password });
      setPw({ current: "", password: "", confirm: "" });
      setPwMsg(t("saved"));
    } catch (e) {
      setPwMsg((e as Error).message);
    }
  };

  return (
    <div className="space-y-4">
      <h1 className="text-lg font-semibold text-slate-100">{t("nav_settings")}</h1>
      {error ? <ErrorBox message={error} /> : null}

      <Card
        title={t("settings_general")}
        actions={
          <button type="button" className="btn-primary !text-xs" onClick={save} disabled={busy}>
            {busy ? <Spinner small /> : null}
            {t("save")}
          </button>
        }
      >
        {settings.loading ? (
          <Spinner />
        ) : settings.error ? (
          <ErrorBox message={settings.error} onRetry={settings.reload} />
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Field label={t("subnet")} hint="CIDR (۸ تا ۳۰)">
              <input className="field mono" value={String(form.range ?? "")} onChange={(e) => setForm({ ...form, range: e.target.value })} />
            </Field>
            <Field label={t("mtu")}>
              <input className="field mono" value={String(form.mtu ?? "")} onChange={(e) => setForm({ ...form, mtu: e.target.value as unknown as number })} />
            </Field>
            <Field label={t("ttl")}>
              <input className="field mono" value={String(form.ttl ?? "")} onChange={(e) => setForm({ ...form, ttl: e.target.value as unknown as number })} />
            </Field>
            <Field label="Ping count">
              <input
                className="field mono"
                value={String(form.ping_count ?? "")}
                onChange={(e) => setForm({ ...form, ping_count: e.target.value as unknown as number })}
              />
            </Field>
            <Field label="Backup keep">
              <input
                className="field mono"
                value={String(form.backup_keep ?? "")}
                onChange={(e) => setForm({ ...form, backup_keep: e.target.value as unknown as number })}
              />
            </Field>
            <Field label="Log level">
              <select className="field" value={form.log_level ?? "info"} onChange={(e) => setForm({ ...form, log_level: e.target.value })}>
                <option value="debug">debug</option>
                <option value="info">info</option>
                <option value="warn">warn</option>
                <option value="error">error</option>
              </select>
            </Field>
            <Field label="Forward strategy">
              <select
                className="field"
                value={form.forward_strategy ?? "AsIs"}
                onChange={(e) => setForm({ ...form, forward_strategy: e.target.value })}
              >
                <option value="AsIs">AsIs</option>
                <option value="Change">Change</option>
              </select>
            </Field>
            <Field label="Install source" hint="مخزن/مسیر به‌روزرسانی">
              <input className="field mono" value={String(form.install_source ?? "")} onChange={(e) => setForm({ ...form, install_source: e.target.value })} />
            </Field>
          </div>
        )}
        {saved ? <p className="mt-3 text-xs text-emerald-300">{t("saved")} — همین فایل را CLI هم می‌خواند</p> : null}
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={t("change_password")}>
          <div className="space-y-3">
            <Field label={t("current_password")}>
              <input className="field" type="password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} />
            </Field>
            <Field label={t("new_password")} hint="≥ 10">
              <input className="field" type="password" value={pw.password} onChange={(e) => setPw({ ...pw, password: e.target.value })} />
            </Field>
            <Field label={t("create_password")}>
              <input className="field" type="password" value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} />
            </Field>
            {pwMsg ? <p className="text-xs text-slate-300">{pwMsg}</p> : null}
            <button type="button" className="btn-primary !text-xs" onClick={changePassword} disabled={!pw.current || pw.password.length < 10}>
              {t("save")}
            </button>
          </div>
        </Card>

        <Card title={t("sessions")}>
          {sessions.loading ? (
            <Spinner />
          ) : (
            <ul className="divide-y divide-white/5 text-sm">
              {(sessions.data ?? []).map((s) => (
                <li key={s.id} className="flex items-center justify-between gap-2 py-2">
                  <div>
                    <div className="mono text-[12px] text-slate-200">
                      {s.id} {s.current ? <span className="text-emerald-300">(this)</span> : null}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {s.ip} · {s.client}
                    </div>
                  </div>
                  {!s.current ? (
                    <button
                      type="button"
                      className="btn-danger !px-2 !py-1 !text-[11px]"
                      onClick={async () => {
                        await api.post("/api/auth/sessions/revoke", { id: s.id });
                        sessions.reload();
                      }}
                    >
                      {t("delete")}
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card
        title={t("system_version")}
        actions={
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="btn-ghost !px-2 !py-1 !text-[11px]"
              disabled={checking}
              onClick={async () => {
                setChecking(true);
                try {
                  await api.get<VersionReport>("/api/version?refresh=1");
                } finally {
                  version.reload();
                  setChecking(false);
                }
              }}
            >
              {checking ? t("checking") : t("check_now")}
            </button>
            <button
              type="button"
              className="btn-primary !px-2 !py-1 !text-[11px]"
              onClick={() => jobs.start("update", api.post("/api/web/update"), () => version.reload())}
            >
              {t("update_all")}
            </button>
          </div>
        }
      >
        {version.loading ? (
          <Spinner />
        ) : version.error ? (
          <ErrorBox message={version.error} onRetry={version.reload} />
        ) : (
          (() => {
            const v = version.data!;
            const labels: Record<VersionReport["status"], string> = {
              up_to_date: t("up_to_date"),
              update_available: t("update_available"),
              mismatch: t("version_mismatch"),
              check_failed: t("check_failed"),
              update_failed: t("update_failed_last"),
              unknown: t("unknown_version"),
            };
            const tone =
              v.status === "up_to_date"
                ? "bg-brand-500/15 text-brand-300"
                : v.status === "update_available"
                  ? "bg-signal-warn/15 text-signal-warn"
                  : "bg-signal-danger/15 text-signal-danger";
            return (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`pill ${tone}`}>{labels[v.status]}</span>
                  {v.check === "failed" ? (
                    <span className="text-[11.5px] text-signal-danger">{v.check_error ?? t("check_failed")}</span>
                  ) : null}
                </div>
                <dl className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                  {[
                    [t("installed_version"), v.installed ?? t("unknown_version")],
                    [t("latest_version"), v.latest ?? "—"],
                    [t("build_id"), v.build.id ?? "—"],
                    [
                      t("last_update"),
                      v.last_update
                        ? `${v.last_update.result === "success" ? t("up_to_date") : t("update_failed_last")} · ${v.last_update.at ?? ""}`
                        : "—",
                    ],
                  ].map(([k, val]) => (
                    <div key={k}>
                      <dt className="text-[11px] text-slate-400">{k}</dt>
                      <dd className="mono break-words text-slate-100">{val}</dd>
                    </div>
                  ))}
                </dl>
                <table className="mt-4 w-full text-left text-[12px]">
                  <thead className="text-[11px] text-slate-400">
                    <tr>
                      <th className="py-1 font-normal">{t("component")}</th>
                      <th className="py-1 font-normal">{t("installed_version")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {v.components.map((c) => {
                      const differs = c.version && v.installed && c.version.replace(/^v/, "") !== v.installed.replace(/^v/, "");
                      return (
                        <tr key={c.key} className="border-t border-white/5">
                          <td className="py-1.5 text-slate-300" dir="ltr">
                            {c.key}
                          </td>
                          <td className={`mono py-1.5 ${!c.version ? "text-signal-danger" : differs ? "text-signal-warn" : "text-slate-200"}`}>
                            {c.version ?? t("unknown_version")}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {v.release?.notes ? (
                  <details className="mt-3 text-xs text-slate-400">
                    <summary className="cursor-pointer">{t("release_notes")}</summary>
                    <p className="mt-2 whitespace-pre-wrap">{v.release.notes}</p>
                  </details>
                ) : null}
              </>
            );
          })()
        )}
      </Card>

      <Card title={t("host_info")}>
        {status.loading ? (
          <Spinner />
        ) : status.error ? (
          <ErrorBox message={status.error} onRetry={status.reload} />
        ) : (
          <>
            <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
              {[
                [t("listen"), status.data!.listen],
                [t("web_version"), status.data!.version],
                [t("cli_version"), status.data!.cli_version],
                [t("job_queue"), `${status.data!.jobs.queued} queued · ${status.data!.jobs.running} running`],
                ["24h", `${status.data!.jobs.succeeded24h} ok · ${status.data!.jobs.failed24h} failed`],
                ["public url", status.data!.public_url ?? "—"],
              ].map(([k, v]) => (
                <div key={k}>
                  <dt className="text-[11px] text-slate-400">{k}</dt>
                  <dd className="mono text-slate-100">{v}</dd>
                </div>
              ))}
            </dl>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <button
                type="button"
                className="btn-ghost !text-xs"
                onClick={() => jobs.start("update", api.post("/api/web/update"), status.reload)}
              >
                update
              </button>
              <span className="mono text-[11px] text-slate-500">
                {status.data!.loopback_only ? "127.0.0.1 only" : "remote access enabled"}
              </span>
            </div>
          </>
        )}
      </Card>
    </div>
  );
}

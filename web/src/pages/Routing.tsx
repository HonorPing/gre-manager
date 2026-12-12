import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useAsync, type JobController } from "../lib/hooks";
import { Card, Empty, ErrorBox, Field, Spinner } from "../components/ui";

/** Routing lives inside the 3x-ui panel, so every read and write here is a
 *  CLI call whose output is shown to the operator as it happens. */
export function RoutingPage({ jobs }: { jobs: JobController }) {
  const { t } = useI18n();
  const panels = useAsync(() => api.get<Array<{ name: string; role?: string }>>("/api/panels"), []);
  const [panel, setPanel] = useState("");
  const [out, setOut] = useState<string>("");
  const [form, setForm] = useState({ inbound_tag: "", outbound_tag: "", rule_tag: "" });
  const [del, setDel] = useState("");
  const [dest, setDest] = useState({ rule_tag: "", address: "", port: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!panel && panels.data?.length) setPanel(panels.data[0]!.name);
  }, [panels.data, panel]);

  useEffect(() => {
    const last = jobs.history[0];
    if (!last || !["succeeded", "failed"].includes(last.status)) return;
    void api
      .get<{ result?: { tail?: string }; error: string | null }>(`/api/jobs/${last.id}`)
      .then((job) => setOut(job.result?.tail ?? job.error ?? ""))
      .catch(() => undefined);
  }, [jobs.history]);

  const run = async (label: string, req: Promise<{ job: { id: string } }>) => {
    setBusy(true);
    setError(null);
    try {
      await jobs.start(label, req as Promise<{ job: never }>);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-lg font-semibold text-slate-100">{t("nav_routing")}</h1>
        <span className="text-xs text-slate-500">{t("routing_hint")}</span>
      </div>
      {error ? <ErrorBox message={error} /> : null}

      <Card title={t("panel")}>
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-[200px] flex-1">
            <Field label={t("panel")}>
              <select className="field" value={panel} onChange={(e) => setPanel(e.target.value)}>
                {(panels.data ?? []).map((p) => (
                  <option key={p.name} value={p.name}>
                    {p.name} ({p.role ?? "?"})
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <button
            type="button"
            className="btn-primary !text-xs"
            disabled={!panel || busy}
            onClick={() => void run(`${t("list_rules")}: ${panel}`, api.post("/api/routing/list", { panel }))}
          >
            {t("list_rules")}
          </button>
          <button
            type="button"
            className="btn-ghost !text-xs"
            disabled={!panel || busy}
            onClick={() => void run(`${t("check_routing")}: ${panel}`, api.post("/api/routing/check", { panel }))}
          >
            {t("check_routing")}
          </button>
        </div>
        {!panels.data?.length && !panels.loading ? <Empty text="اول یک پنل اضافه کنید." /> : null}
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={t("add_rule")}>
          <div className="space-y-3">
            <Field label="Inbound tag">
              <input className="field mono" value={form.inbound_tag} onChange={(e) => setForm({ ...form, inbound_tag: e.target.value })} />
            </Field>
            <Field label="Outbound tag">
              <input className="field mono" value={form.outbound_tag} onChange={(e) => setForm({ ...form, outbound_tag: e.target.value })} />
            </Field>
            <Field label={t("rule_tag")} hint="خالی = خودکار">
              <input className="field mono" value={form.rule_tag} onChange={(e) => setForm({ ...form, rule_tag: e.target.value })} />
            </Field>
            <button
              type="button"
              className="btn-primary w-full !text-xs"
              disabled={!panel || busy || !form.inbound_tag || !form.outbound_tag}
              onClick={() =>
                void run(`${t("add_rule")}: ${panel}`, api.post("/api/routing/add", {
                  panel,
                  inbound_tag: form.inbound_tag,
                  outbound_tag: form.outbound_tag,
                  ...(form.rule_tag ? { rule_tag: form.rule_tag } : {}),
                }))
              }
            >
              {t("create")}
            </button>
          </div>
        </Card>

        <Card title={t("delete_rule")}>
          <div className="space-y-3">
            <Field label={t("select_rule")}>
              <input className="field mono" placeholder="rule-tag" value={del} onChange={(e) => setDel(e.target.value)} />
            </Field>
            <button
              type="button"
              className="btn-danger w-full !text-xs"
              disabled={!panel || busy || !del}
              onClick={() => void run(`${t("delete_rule")}: ${del}`, api.post("/api/routing/delete", { panel, rule_tag: del }))}
            >
              {t("delete")}
            </button>
          </div>
        </Card>

        <Card title={t("set_destination")} className="lg:col-span-2">
          <div className="grid gap-3 sm:grid-cols-4">
            <Field label={t("rule_tag")}>
              <input className="field mono" value={dest.rule_tag} onChange={(e) => setDest({ ...dest, rule_tag: e.target.value })} />
            </Field>
            <Field label={t("target_address")}>
              <input className="field mono" value={dest.address} onChange={(e) => setDest({ ...dest, address: e.target.value })} />
            </Field>
            <Field label={t("target_port")}>
              <input className="field mono" value={dest.port} onChange={(e) => setDest({ ...dest, port: e.target.value })} />
            </Field>
            <div className="flex items-end">
              <button
                type="button"
                className="btn-primary w-full !text-xs"
                disabled={!panel || busy || !dest.rule_tag || !dest.address}
                onClick={() =>
                  void run(`${t("set_destination")}: ${dest.rule_tag}`, api.post("/api/routing/destination", {
                    panel,
                    rule_tag: dest.rule_tag,
                    address: dest.address,
                    ...(dest.port ? { port: Number(dest.port) } : {}),
                  }))
                }
              >
                {t("save")}
              </button>
            </div>
          </div>
        </Card>
      </div>

      <Card title={t("output")}>
        {busy ? (
          <Spinner />
        ) : out ? (
          <pre dir="ltr" className="mono max-h-72 overflow-auto whitespace-pre-wrap rounded-xl bg-black/40 p-3 text-[11.5px] text-slate-300">
            {out}
          </pre>
        ) : (
          <Empty text={t("routing_hint")} />
        )}
      </Card>
    </div>
  );
}

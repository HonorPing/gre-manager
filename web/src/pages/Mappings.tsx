import { useState } from "react";
import { api } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useAsync, type JobController } from "../lib/hooks";
import { Card, Confirm, Empty, ErrorBox, Field, Modal, Spinner } from "../components/ui";

interface Mapping {
  name: string;
  gre_tunnel?: string;
  panel?: string;
  inbound_tag?: string;
  outbound_tag?: string;
  routing_rule?: string;
  inbound_port?: number;
  remote_service?: number;
  description?: string;
  status?: string;
}

const empty = { name: "", tunnel: "", panel: "", inbound: "", outbound: "", remote_service: "", description: "" };

export function MappingsPage({ jobs }: { jobs: JobController }) {
  const { t } = useI18n();
  const list = useAsync(() => api.get<Mapping[]>("/api/mappings"), []);
  const panels = useAsync(() => api.get<Array<{ name: string }>>("/api/panels"), []);
  const tunnels = useAsync(() => api.get<Array<{ name: string }>>("/api/tunnels"), []);
  const inbounds = useAsync(() => api.get<Array<{ name: string; tag?: string }>>("/api/inbounds"), []);
  const outbounds = useAsync(() => api.get<Array<{ name: string; tag?: string }>>("/api/outbounds"), []);
  const [form, setForm] = useState({ ...empty });
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState<Mapping | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      await jobs.start(
        `${t("add_mapping")}: ${form.name}`,
        api.post("/api/mappings", {
          name: form.name,
          tunnel: form.tunnel,
          panel: form.panel,
          inbound: form.inbound,
          outbound: form.outbound,
          ...(form.remote_service ? { remote_service: Number(form.remote_service) } : {}),
          ...(form.description ? { description: form.description } : {}),
        }),
        list.reload,
      );
      setOpen(false);
      setForm({ ...empty });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-lg font-semibold text-slate-100">{t("nav_mappings")}</h1>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-ghost !text-xs" onClick={list.reload}>
            {t("refresh")}
          </button>
          <button
            type="button"
            className="btn-ghost !text-xs"
            onClick={() => jobs.start(t("test"), api.post("/api/mappings/test-all"), list.reload)}
          >
            {t("test")} ({t("all")})
          </button>
          <button type="button" className="btn-primary !text-xs" onClick={() => setOpen(true)}>
            {t("add_mapping")}
          </button>
        </div>
      </div>
      {error ? <ErrorBox message={error} /> : null}

      <Card>
        {list.loading ? (
          <div className="grid place-items-center py-10">
            <Spinner />
          </div>
        ) : list.error ? (
          <ErrorBox message={list.error} onRetry={list.reload} />
        ) : !list.data?.length ? (
          <Empty />
        ) : (
          <div className="table-wrap">
            <table className="tbl">
              <thead>
                <tr>
                  <th>{t("name")}</th>
                  <th>{t("tunnel")}</th>
                  <th>{t("panel")}</th>
                  <th>In → Out</th>
                  <th>{t("remote_service")}</th>
                  <th>{t("status")}</th>
                  <th>{t("actions")}</th>
                </tr>
              </thead>
              <tbody>
                {list.data.map((m) => (
                  <tr key={m.name}>
                    <td className="font-medium">{m.name}</td>
                    <td className="mono">{m.gre_tunnel ?? "—"}</td>
                    <td>{m.panel ?? "—"}</td>
                    <td className="mono text-[11.5px]">
                      {m.inbound_tag ?? "—"} → {m.outbound_tag ?? "—"}
                    </td>
                    <td className="mono">{m.remote_service ?? "—"}</td>
                    <td className="text-xs text-slate-400">{m.status ?? "—"}</td>
                    <td>
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          className="btn-ghost !px-2 !py-1 !text-[11px]"
                          onClick={() => jobs.start(`${t("test")}: ${m.name}`, api.post(`/api/mappings/${m.name}/test`), list.reload)}
                        >
                          {t("test")}
                        </button>
                        <button type="button" className="btn-danger !px-2 !py-1 !text-[11px]" onClick={() => setRemoving(m)}>
                          {t("delete")}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal
        open={open}
        title={t("add_mapping")}
        onClose={() => setOpen(false)}
        footer={
          <>
            <button type="button" className="btn-ghost" onClick={() => setOpen(false)}>
              {t("cancel")}
            </button>
            <button
              type="button"
              className="btn-primary"
              onClick={create}
              disabled={busy || !form.name || !form.tunnel || !form.panel || !form.inbound || !form.outbound}
            >
              {busy ? <Spinner small /> : null}
              {t("create")}
            </button>
          </>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("name")}>
            <input className="field mono" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </Field>
          <Field label={t("tunnel")}>
            <select className="field" value={form.tunnel} onChange={(e) => setForm({ ...form, tunnel: e.target.value })}>
              <option value="">—</option>
              {(tunnels.data ?? []).map((x) => (
                <option key={x.name} value={x.name}>
                  {x.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("panel")}>
            <select className="field" value={form.panel} onChange={(e) => setForm({ ...form, panel: e.target.value })}>
              <option value="">—</option>
              {(panels.data ?? []).map((p) => (
                <option key={p.name} value={p.name}>
                  {p.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("remote_service")} hint="پورت سرویس در سرور خارج">
            <input className="field mono" value={form.remote_service} onChange={(e) => setForm({ ...form, remote_service: e.target.value })} />
          </Field>
          <Field label={t("inbound")} hint="tag یا نام inbound">
            <input className="field mono" list="inbounds-list" value={form.inbound} onChange={(e) => setForm({ ...form, inbound: e.target.value })} />
            <datalist id="inbounds-list">
              {(inbounds.data ?? []).map((x) => (
                <option key={x.name} value={x.tag ?? x.name} />
              ))}
            </datalist>
          </Field>
          <Field label={t("outbound")}>
            <input className="field mono" list="outbounds-list" value={form.outbound} onChange={(e) => setForm({ ...form, outbound: e.target.value })} />
            <datalist id="outbounds-list">
              {(outbounds.data ?? []).map((x) => (
                <option key={x.name} value={x.tag ?? x.name} />
              ))}
            </datalist>
          </Field>
          <Field label={t("describe")}>
            <input className="field" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </Field>
        </div>
      </Modal>

      <Confirm
        open={!!removing}
        title={`${t("delete")} — ${removing?.name ?? ""}`}
        message={t("confirm_delete")}
        onCancel={() => setRemoving(null)}
        onConfirm={async () => {
          if (!removing) return;
          await jobs.start(`${t("delete")}: ${removing.name}`, api.del(`/api/mappings/${removing.name}`), list.reload);
          setRemoving(null);
        }}
      />
    </div>
  );
}

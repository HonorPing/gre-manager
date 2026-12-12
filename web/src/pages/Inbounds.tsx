import { useState } from "react";
import { api } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useAsync, type JobController } from "../lib/hooks";
import { Card, Confirm, Empty, ErrorBox, Field, Modal, Spinner } from "../components/ui";

interface Inbound {
  name: string;
  panel?: string;
  tag?: string;
  kind?: string;
  protocol?: string;
  port?: number;
  network?: string;
  target_address?: string;
  target_port?: number;
  gre_tunnel?: string | null;
}

interface Panel {
  name: string;
  role?: string;
}

const empty = { name: "", panel: "", port: "", network: "tcp", target_address: "", target_port: "", tunnel: "" };

export function InboundsPage({ jobs }: { jobs: JobController }) {
  const { t } = useI18n();
  const list = useAsync(() => api.get<Inbound[]>("/api/inbounds"), []);
  const panels = useAsync(() => api.get<Panel[]>("/api/panels"), []);
  const tunnels = useAsync(() => api.get<Array<{ name: string }>>("/api/tunnels"), []);
  const [form, setForm] = useState({ ...empty });
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState<Inbound | null>(null);
  const [editing, setEditing] = useState<Inbound | null>(null);
  const [editForm, setEditForm] = useState({ target_address: "", target_port: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      await jobs.start(
        `${t("add_inbound")}: ${form.name}`,
        api.post("/api/inbounds", {
          name: form.name,
          panel: form.panel,
          ...(form.port ? { port: Number(form.port) } : {}),
          network: form.network,
          ...(form.target_address ? { target_address: form.target_address } : {}),
          ...(form.target_port ? { target_port: Number(form.target_port) } : {}),
          ...(form.tunnel ? { tunnel: form.tunnel } : {}),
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
        <h1 className="text-lg font-semibold text-slate-100">{t("nav_inbounds")}</h1>
        <div className="flex gap-2">
          <button type="button" className="btn-ghost !text-xs" onClick={list.reload}>
            {t("refresh")}
          </button>
          <button type="button" className="btn-primary !text-xs" onClick={() => setOpen(true)}>
            {t("add_inbound")}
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
                  <th>{t("panel")}</th>
                  <th>{t("port")}</th>
                  <th>{t("network")}</th>
                  <th>{t("target_address")}</th>
                  <th>{t("target_port")}</th>
                  <th>{t("actions")}</th>
                </tr>
              </thead>
              <tbody>
                {list.data.map((r) => (
                  <tr key={r.name}>
                    <td className="font-medium">{r.name}</td>
                    <td>{r.panel}</td>
                    <td className="mono">{r.port ?? "—"}</td>
                    <td className="mono">{r.network ?? "tcp"}</td>
                    <td className="mono">{r.target_address ?? "—"}</td>
                    <td className="mono">{r.target_port ?? "—"}</td>
                    <td>
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          className="btn-ghost !px-2 !py-1 !text-[11px]"
                          onClick={() => {
                            setEditing(r);
                            setEditForm({ target_address: r.target_address ?? "", target_port: r.target_port ? String(r.target_port) : "" });
                          }}
                        >
                          {t("edit")}
                        </button>
                        <button type="button" className="btn-danger !px-2 !py-1 !text-[11px]" onClick={() => setRemoving(r)}>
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
        title={t("add_inbound")}
        onClose={() => setOpen(false)}
        footer={
          <>
            <button type="button" className="btn-ghost" onClick={() => setOpen(false)}>
              {t("cancel")}
            </button>
            <button type="button" className="btn-primary" onClick={create} disabled={busy || !form.name || !form.panel}>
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
          <Field label={t("port")} hint="خالی = خودکار">
            <input className="field mono" value={form.port} onChange={(e) => setForm({ ...form, port: e.target.value })} />
          </Field>
          <Field label={t("tunnel")} hint="مقصد از مسیر GRE">
            <select className="field" value={form.tunnel} onChange={(e) => setForm({ ...form, tunnel: e.target.value })}>
              <option value="">—</option>
              {(tunnels.data ?? []).map((tn) => (
                <option key={tn.name} value={tn.name}>
                  {tn.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label={t("target_address")} hint="خالی = IP انتهای تونل">
            <input className="field mono" value={form.target_address} onChange={(e) => setForm({ ...form, target_address: e.target.value })} />
          </Field>
          <Field label={t("target_port")}>
            <input className="field mono" value={form.target_port} onChange={(e) => setForm({ ...form, target_port: e.target.value })} />
          </Field>
        </div>
      </Modal>

      <Modal
        open={!!editing}
        title={`${t("edit")} — ${editing?.name ?? ""}`}
        onClose={() => setEditing(null)}
        footer={
          <>
            <button type="button" className="btn-ghost" onClick={() => setEditing(null)}>
              {t("cancel")}
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={busy}
              onClick={async () => {
                if (!editing) return;
                setBusy(true);
                try {
                  await jobs.start(
                    `${t("edit")}: ${editing.name}`,
                    api.patch(`/api/inbounds/${editing.name}`, {
                      ...(editForm.target_address ? { target_address: editForm.target_address } : {}),
                      ...(editForm.target_port ? { target_port: Number(editForm.target_port) } : {}),
                    }),
                    list.reload,
                  );
                  setEditing(null);
                } catch (e) {
                  setError((e as Error).message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              {busy ? <Spinner small /> : null}
              {t("save")}
            </button>
          </>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("target_address")}>
            <input className="field mono" value={editForm.target_address} onChange={(e) => setEditForm({ ...editForm, target_address: e.target.value })} />
          </Field>
          <Field label={t("target_port")}>
            <input className="field mono" value={editForm.target_port} onChange={(e) => setEditForm({ ...editForm, target_port: e.target.value })} />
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
          await jobs.start(`${t("delete")}: ${removing.name}`, api.del(`/api/inbounds/${removing.name}`), list.reload);
          setRemoving(null);
        }}
      />
    </div>
  );
}

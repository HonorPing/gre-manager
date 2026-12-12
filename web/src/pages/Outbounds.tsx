import { useState } from "react";
import { api } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useAsync, type JobController } from "../lib/hooks";
import { Card, Confirm, Empty, ErrorBox, Field, Modal, Spinner } from "../components/ui";

interface Outbound {
  name: string;
  panel?: string;
  tag?: string;
  gre_tunnel?: string;
  original_address?: string;
  original_port?: number;
  network?: string;
  security?: string;
  linked_vless?: string;
}

const empty = { link: "", tunnel: "", panel: "", tag: "" };

export function OutboundsPage({ jobs }: { jobs: JobController }) {
  const { t } = useI18n();
  const list = useAsync(() => api.get<Outbound[]>("/api/outbounds"), []);
  const panels = useAsync(() => api.get<Array<{ name: string }>>("/api/panels"), []);
  const tunnels = useAsync(() => api.get<Array<{ name: string }>>("/api/tunnels"), []);
  const [form, setForm] = useState({ ...empty });
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState<Outbound | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      await jobs.start(
        `${t("add_outbound")}: ${form.tag || form.panel}`,
        api.post("/api/outbounds", {
          link: form.link.trim(),
          tunnel: form.tunnel,
          panel: form.panel,
          ...(form.tag ? { tag: form.tag } : {}),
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
        <h1 className="text-lg font-semibold text-slate-100">{t("nav_outbounds")}</h1>
        <div className="flex gap-2">
          <button type="button" className="btn-ghost !text-xs" onClick={list.reload}>
            {t("refresh")}
          </button>
          <button type="button" className="btn-primary !text-xs" onClick={() => setOpen(true)}>
            {t("add_outbound")}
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
                  <th>{t("tunnel")}</th>
                  <th>{t("host")}</th>
                  <th>{t("port")}</th>
                  <th>{t("actions")}</th>
                </tr>
              </thead>
              <tbody>
                {list.data.map((r) => (
                  <tr key={r.name}>
                    <td className="font-medium mono">{r.tag ?? r.name}</td>
                    <td>{r.panel}</td>
                    <td className="mono">{r.gre_tunnel ?? "—"}</td>
                    <td className="mono">{r.original_address ?? "—"}</td>
                    <td className="mono">{r.original_port ?? "—"}</td>
                    <td>
                      <button type="button" className="btn-danger !px-2 !py-1 !text-[11px]" onClick={() => setRemoving(r)}>
                        {t("delete")}
                      </button>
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
        title={t("add_outbound")}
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
              disabled={busy || !form.link.trim().startsWith("vless://") || !form.tunnel || !form.panel}
            >
              {busy ? <Spinner small /> : null}
              {t("create")}
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label={`${t("link")} (vless://…)`}>
            <textarea dir="ltr" className="field mono h-24" value={form.link} onChange={(e) => setForm({ ...form, link: e.target.value })} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label={t("tunnel")}>
              <select className="field" value={form.tunnel} onChange={(e) => setForm({ ...form, tunnel: e.target.value })}>
                <option value="">—</option>
                {(tunnels.data ?? []).map((tn) => (
                  <option key={tn.name} value={tn.name}>
                    {tn.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t("panel")} hint="پنل ایران">
              <select className="field" value={form.panel} onChange={(e) => setForm({ ...form, panel: e.target.value })}>
                <option value="">—</option>
                {(panels.data ?? []).map((p) => (
                  <option key={p.name} value={p.name}>
                    {p.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Tag" hint="اختیاری">
              <input className="field mono" value={form.tag} onChange={(e) => setForm({ ...form, tag: e.target.value })} />
            </Field>
          </div>
        </div>
      </Modal>

      <Confirm
        open={!!removing}
        title={`${t("delete")} — ${removing?.tag ?? removing?.name ?? ""}`}
        message={t("confirm_delete")}
        onCancel={() => setRemoving(null)}
        onConfirm={async () => {
          if (!removing) return;
          const id = removing.name ?? removing.tag!;
          await jobs.start(`${t("delete")}: ${id}`, api.del(`/api/outbounds/${id}`), list.reload);
          setRemoving(null);
        }}
      />
    </div>
  );
}

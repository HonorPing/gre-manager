import { useState } from "react";
import { api, waitJobDone } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useAsync, type JobController } from "../lib/hooks";
import { Card, Confirm, CopyButton, Empty, ErrorBox, Field, Modal, Spinner } from "../components/ui";

interface Vless {
  name: string;
  panel?: string;
  port?: number;
  network?: string;
  security?: string;
  flow?: string;
  sni?: string;
  uuid?: string;
  link?: string;
}

const empty = { name: "", panel: "", port: "", network: "tcp", security: "none", flow: "", sni: "", uuid: "" };

export function VlessPage({ jobs }: { jobs: JobController }) {
  const { t } = useI18n();
  const list = useAsync(() => api.get<Vless[]>("/api/vless"), []);
  const panels = useAsync(() => api.get<Array<{ name: string; role?: string }>>("/api/panels"), []);
  const [form, setForm] = useState({ ...empty });
  const [open, setOpen] = useState(false);
  const [removing, setRemoving] = useState<Vless | null>(null);
  const [link, setLink] = useState<{ name: string; value: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      await jobs.start(
        `${t("add_vless")}: ${form.name}`,
        api.post("/api/vless", {
          name: form.name,
          panel: form.panel,
          ...(form.port ? { port: Number(form.port) } : {}),
          network: form.network,
          security: form.security,
          ...(form.flow ? { flow: form.flow } : {}),
          ...(form.sni ? { sni: form.sni } : {}),
          ...(form.uuid ? { uuid: form.uuid } : {}),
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

  const getLink = async (name: string) => {
    try {
      const job = await jobs.start(`${t("link")}: ${name}`, api.post(`/api/vless/${name}/link`));
      if (!job) return;
      const done = await waitJobDone(job.id);
      setLink({ name, value: String(done.result?.url ?? done.result?.text ?? done.error ?? "") });
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-lg font-semibold text-slate-100">{t("nav_vless")}</h1>
        <div className="flex gap-2">
          <button type="button" className="btn-ghost !text-xs" onClick={list.reload}>
            {t("refresh")}
          </button>
          <button type="button" className="btn-primary !text-xs" onClick={() => setOpen(true)}>
            {t("add_vless")}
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
                  <th>{t("security")}</th>
                  <th>{t("flow")}</th>
                  <th>{t("uuid")}</th>
                  <th>{t("actions")}</th>
                </tr>
              </thead>
              <tbody>
                {list.data.map((r) => (
                  <tr key={r.name}>
                    <td className="font-medium">{r.name}</td>
                    <td>{r.panel}</td>
                    <td className="mono">{r.port ?? "—"}</td>
                    <td className="mono">{r.security ?? "none"}</td>
                    <td className="mono">{r.flow || "—"}</td>
                    <td className="mono max-w-[16ch] truncate">{r.uuid ?? "—"}</td>
                    <td>
                      <div className="flex flex-wrap gap-1.5">
                        <button type="button" className="btn-ghost !px-2 !py-1 !text-[11px]" onClick={() => void getLink(r.name)}>
                          {t("get_link")}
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
        title={t("add_vless")}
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
          <Field label={t("panel")} hint="پنل خارج">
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
          <Field label={t("network")}>
            <select className="field" value={form.network} onChange={(e) => setForm({ ...form, network: e.target.value })}>
              <option value="tcp">tcp</option>
              <option value="ws">ws</option>
              <option value="grpc">grpc</option>
            </select>
          </Field>
          <Field label={t("security")}>
            <select className="field" value={form.security} onChange={(e) => setForm({ ...form, security: e.target.value })}>
              <option value="none">none</option>
              <option value="tls">tls</option>
            </select>
          </Field>
          <Field label={t("sni")}>
            <input className="field mono" value={form.sni} onChange={(e) => setForm({ ...form, sni: e.target.value })} />
          </Field>
        </div>
      </Modal>

      <Modal open={!!link} title={`${t("link")} — ${link?.name ?? ""}`} onClose={() => setLink(null)}>
        <div className="mb-2 flex justify-end">
          <CopyButton value={link?.value ?? ""} />
        </div>
        <textarea dir="ltr" readOnly className="field mono h-28" value={link?.value ?? ""} />
      </Modal>

      <Confirm
        open={!!removing}
        title={`${t("delete")} — ${removing?.name ?? ""}`}
        message={t("confirm_delete")}
        onCancel={() => setRemoving(null)}
        onConfirm={async () => {
          if (!removing) return;
          await jobs.start(`${t("delete")}: ${removing.name}`, api.del(`/api/vless/${removing.name}`), list.reload);
          setRemoving(null);
        }}
      />
    </div>
  );
}

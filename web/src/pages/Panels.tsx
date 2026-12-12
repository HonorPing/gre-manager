import { useState } from "react";
import { api } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useAsync, type JobController } from "../lib/hooks";
import { Card, Confirm, Empty, ErrorBox, Field, Modal, Spinner } from "../components/ui";

interface Panel {
  name: string;
  host: string;
  port?: number;
  base_path?: string;
  scheme?: string;
  username?: string;
  role?: string;
  public_ip?: string;
  gre_tunnel?: string;
  insecure?: boolean;
  has_password: boolean;
  has_api_token: boolean;
}

const empty = { name: "", host: "", port: "2053", base_path: "", scheme: "https", username: "", password: "", api_token: "", role: "foreign", public_ip: "", gre_tunnel: "" };

export function PanelsPage({ jobs }: { jobs: JobController }) {
  const { t } = useI18n();
  const list = useAsync(() => api.get<Panel[]>("/api/panels"), []);
  const tunnels = useAsync(() => api.get<Array<{ name: string }>>("/api/tunnels"), []);
  const [form, setForm] = useState({ ...empty });
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Panel | null>(null);
  const [editForm, setEditForm] = useState({ host: "", port: "", username: "", password: "", api_token: "", role: "", public_ip: "" });
  const [removing, setRemoving] = useState<Panel | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      await jobs.start(
        `${t("add_panel")}: ${form.name}`,
        api.post("/api/panels", {
          name: form.name,
          host: form.host,
          ...(form.port ? { port: Number(form.port) } : {}),
          ...(form.base_path ? { base_path: form.base_path } : {}),
          ...(form.scheme ? { scheme: form.scheme } : {}),
          ...(form.username ? { username: form.username } : {}),
          ...(form.password ? { password: form.password } : {}),
          ...(form.api_token ? { api_token: form.api_token } : {}),
          ...(form.role ? { role: form.role } : {}),
          ...(form.public_ip ? { public_ip: form.public_ip } : {}),
          ...(form.gre_tunnel ? { gre_tunnel: form.gre_tunnel } : {}),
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

  const save = async () => {
    if (!editing) return;
    setBusy(true);
    setError(null);
    try {
      await jobs.start(
        `${t("edit")}: ${editing.name}`,
        api.patch(`/api/panels/${editing.name}`, {
          ...(editForm.host ? { host: editForm.host } : {}),
          ...(editForm.port ? { port: Number(editForm.port) } : {}),
          ...(editForm.username ? { username: editForm.username } : {}),
          ...(editForm.password ? { password: editForm.password } : {}),
          ...(editForm.api_token ? { api_token: editForm.api_token } : {}),
          ...(editForm.role ? { role: editForm.role } : {}),
          ...(editForm.public_ip ? { public_ip: editForm.public_ip } : {}),
        }),
        list.reload,
      );
      setEditing(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-lg font-semibold text-slate-100">{t("nav_panels")}</h1>
        <div className="flex gap-2">
          <button type="button" className="btn-ghost !text-xs" onClick={list.reload}>
            {t("refresh")}
          </button>
          <button type="button" className="btn-primary !text-xs" onClick={() => setOpen(true)}>
            {t("add_panel")}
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
                  <th>{t("host")}</th>
                  <th>{t("role")}</th>
                  <th>{t("public_ip")}</th>
                  <th>{t("api_token")}</th>
                  <th>{t("actions")}</th>
                </tr>
              </thead>
              <tbody>
                {list.data.map((p) => (
                  <tr key={p.name}>
                    <td className="font-medium">{p.name}</td>
                    <td className="mono">
                      {p.scheme ?? "http"}://{p.host}:{p.port ?? 2053}
                      {p.base_path ?? ""}
                    </td>
                    <td>{p.role === "iran" ? "ایران" : "خارج"}</td>
                    <td className="mono">{p.public_ip ?? "—"}</td>
                    <td>
                      <span className={`pill ${p.has_api_token ? "bg-emerald-500/15 text-emerald-300" : p.has_password ? "bg-sky-500/15 text-sky-300" : "bg-red-500/15 text-red-300"}`}>
                        {p.has_api_token ? "token" : p.has_password ? "user/pass" : "—"}
                      </span>
                    </td>
                    <td>
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          className="btn-ghost !px-2 !py-1 !text-[11px]"
                          onClick={() => jobs.start(`${t("test")}: ${p.name}`, api.post(`/api/panels/${p.name}/test`), list.reload)}
                        >
                          {t("test")}
                        </button>
                        <button
                          type="button"
                          className="btn-ghost !px-2 !py-1 !text-[11px]"
                          onClick={() => jobs.start(`${t("diag_panel")}: ${p.name}`, api.post(`/api/diagnostics/panel/${p.name}`), list.reload)}
                        >
                          {t("diagnostics")}
                        </button>
                        <button
                          type="button"
                          className="btn-ghost !px-2 !py-1 !text-[11px]"
                          onClick={() => {
                            setEditing(p);
                            setEditForm({
                              host: p.host ?? "",
                              port: p.port ? String(p.port) : "",
                              username: p.username ?? "",
                              password: "",
                              api_token: "",
                              role: p.role ?? "",
                              public_ip: p.public_ip ?? "",
                            });
                          }}
                        >
                          {t("edit")}
                        </button>
                        <button type="button" className="btn-danger !px-2 !py-1 !text-[11px]" onClick={() => setRemoving(p)}>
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
        title={t("add_panel")}
        onClose={() => setOpen(false)}
        footer={
          <>
            <button type="button" className="btn-ghost" onClick={() => setOpen(false)}>
              {t("cancel")}
            </button>
            <button type="button" className="btn-primary" onClick={create} disabled={busy || !form.name || !form.host}>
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
          <Field label={t("host")}>
            <input className="field mono" value={form.host} onChange={(e) => setForm({ ...form, host: e.target.value })} />
          </Field>
          <Field label={t("port")}>
            <input className="field mono" value={form.port} onChange={(e) => setForm({ ...form, port: e.target.value })} />
          </Field>
          <Field label={t("base_path")}>
            <input className="field mono" value={form.base_path} onChange={(e) => setForm({ ...form, base_path: e.target.value })} />
          </Field>
          <Field label={t("username")}>
            <input className="field" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} />
          </Field>
          <Field label={t("password")}>
            <input className="field" type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
          </Field>
          <Field label={t("api_token")} hint="جایگزین نام کاربری/رمز">
            <input className="field mono" value={form.api_token} onChange={(e) => setForm({ ...form, api_token: e.target.value })} />
          </Field>
          <Field label={t("role")}>
            <select className="field" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
              <option value="foreign">خارج</option>
              <option value="iran">ایران</option>
            </select>
          </Field>
          <Field label={t("public_ip")}>
            <input className="field mono" value={form.public_ip} onChange={(e) => setForm({ ...form, public_ip: e.target.value })} />
          </Field>
          <Field label={t("tunnel")} hint="اتصال پنل از مسیر GRE">
            <select className="field" value={form.gre_tunnel} onChange={(e) => setForm({ ...form, gre_tunnel: e.target.value })}>
              <option value="">—</option>
              {(tunnels.data ?? []).map((tn) => (
                <option key={tn.name} value={tn.name}>
                  {tn.name}
                </option>
              ))}
            </select>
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
            <button type="button" className="btn-primary" onClick={save} disabled={busy}>
              {busy ? <Spinner small /> : null}
              {t("save")}
            </button>
          </>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("host")}>
            <input className="field mono" value={editForm.host} onChange={(e) => setEditForm({ ...editForm, host: e.target.value })} />
          </Field>
          <Field label={t("port")}>
            <input className="field mono" value={editForm.port} onChange={(e) => setEditForm({ ...editForm, port: e.target.value })} />
          </Field>
          <Field label={t("username")}>
            <input className="field" value={editForm.username} onChange={(e) => setEditForm({ ...editForm, username: e.target.value })} />
          </Field>
          <Field label={t("password")} hint="خالی = بدون تغییر">
            <input className="field" type="password" value={editForm.password} onChange={(e) => setEditForm({ ...editForm, password: e.target.value })} />
          </Field>
          <Field label={t("api_token")} hint="خالی = بدون تغییر">
            <input className="field mono" value={editForm.api_token} onChange={(e) => setEditForm({ ...editForm, api_token: e.target.value })} />
          </Field>
          <Field label={t("public_ip")}>
            <input className="field mono" value={editForm.public_ip} onChange={(e) => setEditForm({ ...editForm, public_ip: e.target.value })} />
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
          await jobs.start(`${t("delete")}: ${removing.name}`, api.del(`/api/panels/${removing.name}`), list.reload);
          setRemoving(null);
        }}
      />
    </div>
  );
}

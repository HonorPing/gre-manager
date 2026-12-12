import { useMemo, useState } from "react";
import { api } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useAsync, type JobController } from "../lib/hooks";
import { Confirm, Empty, ErrorBox, Field, Modal, SkeletonBlock, Spinner, StatusDot } from "../components/ui";
import { Icon } from "../components/icons";

export interface ServerRow {
  id: string;
  name: string;
  role: "iran" | "foreign";
  public_ip: string;
  os?: string | null;
  os_version?: string | null;
  status?: string;
  notes?: string;
  ssh?: { enabled?: boolean; host?: string; port?: number; user?: string; key?: string };
  ssh_enabled?: boolean;
  local?: boolean;
  tunnels?: number;
}

const emptyForm = {
  id: "",
  role: "foreign" as "iran" | "foreign",
  public_ip: "",
  alias: "",
  notes: "",
  ssh: false,
  ssh_host: "",
  ssh_port: "22",
  ssh_user: "root",
  ssh_key: "",
};

const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
const ID = /^[a-z][a-z0-9-]{1,19}$/;

export function ServersPage({ jobs }: { jobs: JobController }) {
  const { t } = useI18n();
  const list = useAsync(() => api.get<ServerRow[]>("/api/servers"), []);
  const [query, setQuery] = useState("");
  const [role, setRole] = useState<"all" | "iran" | "foreign">("all");
  const [form, setForm] = useState({ ...emptyForm });
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<ServerRow | null>(null);
  const [editForm, setEditForm] = useState({ public_ip: "", alias: "", notes: "" });
  const [removing, setRemoving] = useState<ServerRow | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const reload = () => list.reload();

  const rows = useMemo(() => {
    const all = list.data ?? [];
    const q = query.trim().toLowerCase();
    return all.filter((s) => {
      if (role !== "all" && s.role !== role) return false;
      if (!q) return true;
      return [s.id, s.name, s.public_ip, s.notes ?? ""].join(" ").toLowerCase().includes(q);
    });
  }, [list.data, query, role]);

  const idError = form.id && !ID.test(form.id) ? t("name_rule") : "";
  const ipError = form.public_ip && !IPV4.test(form.public_ip.trim()) ? t("invalid_ip") : "";

  const add = async () => {
    setBusy(true);
    setError(null);
    try {
      const job = await jobs.start(
        `${t("server_add")}: ${form.id}`,
        api.post("/api/servers", {
          id: form.id,
          role: form.role,
          public_ip: form.public_ip.trim(),
          ...(form.alias ? { alias: form.alias } : {}),
          ...(form.notes ? { notes: form.notes } : {}),
          ...(form.ssh && form.ssh_host
            ? {
                ssh_host: form.ssh_host.trim(),
                ssh_port: Number(form.ssh_port || 22),
                ssh_user: form.ssh_user || "root",
                ...(form.ssh_key ? { ssh_key: form.ssh_key.trim() } : {}),
              }
            : {}),
        }),
        reload,
      );
      if (!job) return;
      setAdding(false);
      setForm({ ...emptyForm });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const saveEdit = async () => {
    if (!editing) return;
    setBusy(true);
    setError(null);
    try {
      const job = await jobs.start(
        `${t("server_edit")}: ${editing.id}`,
        api.patch(`/api/servers/${editing.id}`, {
          ...(editForm.public_ip && editForm.public_ip !== editing.public_ip
            ? { public_ip: editForm.public_ip }
            : {}),
          ...(editForm.alias !== (editing.name ?? "") ? { alias: editForm.alias } : {}),
          ...(editForm.notes !== (editing.notes ?? "") ? { notes: editForm.notes } : {}),
        }),
        reload,
      );
      if (!job) return;
      setEditing(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const probe = (s: ServerRow) =>
    void jobs.start(`${t("server_probe")}: ${s.id}`, api.post(`/api/servers/${s.id}/probe`, {}), reload);

  const remove = async () => {
    if (!removing) return;
    try {
      const job = await jobs.start(
        `${t("delete")}: ${removing.id}`,
        api.del(`/api/servers/${removing.id}`),
        reload,
      );
      if (!job) return;
      setRemoving(null);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const sshOn = (s: ServerRow) => s.ssh_enabled ?? Boolean(s.ssh?.enabled);

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="eyebrow">{t("nav_group_ops")}</p>
          <h1 className="mt-1 text-xl font-semibold text-slate-100">{t("nav_servers")}</h1>
          <p className="mt-1 text-sm text-slate-400">
            <span className="tabular-nums">{list.data?.length ?? 0}</span> {t("servers_count")}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-icon" onClick={reload} aria-label={t("refresh")} title={t("refresh")}>
            <Icon name="refresh" size={16} />
          </button>
          <button type="button" className="btn-primary" onClick={() => setAdding(true)}>
            <Icon name="plus" size={16} />
            {t("server_add")}
          </button>
        </div>
      </header>

      {error ? <ErrorBox message={error} /> : null}

      <div className="flex flex-wrap items-center gap-2">
        <input
          className="field max-w-xs"
          placeholder={t("server_search")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label={t("server_search")}
        />
        <select
          className="field max-w-[12rem]"
          value={role}
          onChange={(e) => setRole(e.target.value as typeof role)}
          aria-label={t("server_role")}
        >
          <option value="all">{t("all_roles")}</option>
          <option value="iran">{t("server_role_iran")}</option>
          <option value="foreign">{t("server_role_foreign")}</option>
        </select>
      </div>

      <section className="card overflow-hidden">
        {list.loading ? (
          <div className="p-4">
            <SkeletonBlock rows={5} />
          </div>
        ) : list.error ? (
          <div className="p-4">
            <ErrorBox message={list.error} onRetry={reload} />
          </div>
        ) : !rows.length ? (
          <Empty
            icon="server"
            text={t("no_servers")}
            action={
              <button type="button" className="btn-primary" onClick={() => setAdding(true)}>
                <Icon name="plus" size={15} />
                {t("server_add")}
              </button>
            }
          />
        ) : (
          <>
            <div className="hidden table-wrap md:block">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>{t("server_id")}</th>
                    <th>{t("server_role")}</th>
                    <th>{t("server_public_ip")}</th>
                    <th>{t("server_os")}</th>
                    <th>{t("server_ssh")}</th>
                    <th>{t("server_status")}</th>
                    <th className="text-end">{t("server_tunnels")}</th>
                    <th className="text-end">{t("actions")}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((s) => (
                    <tr key={s.id}>
                      <td className="font-medium text-slate-100">
                        <span className="inline-flex items-center gap-2">
                          {s.id}
                          {s.local ? (
                            <span className="badge">{t("server_local")}</span>
                          ) : null}
                        </span>
                      </td>
                      <td className="text-slate-400">
                        {s.role === "iran" ? t("server_role_iran") : t("server_role_foreign")}
                      </td>
                      <td className="mono text-slate-300" dir="ltr">
                        {s.public_ip}
                      </td>
                      <td className="text-slate-400">{s.os ? `${s.os} ${s.os_version ?? ""}`.trim() : "—"}</td>
                      <td className="text-slate-400">{sshOn(s) ? s.ssh?.host ?? "on" : "—"}</td>
                      <td>
                        <span className="inline-flex items-center gap-1.5 text-xs text-slate-400">
                          <StatusDot
                            tone={
                              s.status === "local" || s.status === "reachable"
                                ? "good"
                                : s.status === "unreachable"
                                  ? "bad"
                                  : "idle"
                            }
                          />
                          {s.status ?? "unknown"}
                        </span>
                      </td>
                      <td className="num text-end text-slate-400">{s.tunnels ?? 0}</td>
                      <td>
                        <div className="flex justify-end gap-1">
                          <button
                            type="button"
                            className="btn-icon !h-8 !w-8"
                            title={t("server_probe")}
                            aria-label={`${t("server_probe")}: ${s.id}`}
                            onClick={() => probe(s)}
                          >
                            <Icon name="diagnostics" size={14} />
                          </button>
                          <button
                            type="button"
                            className="btn-icon !h-8 !w-8"
                            title={t("edit")}
                            aria-label={`${t("edit")}: ${s.id}`}
                            onClick={() => {
                              setEditing(s);
                              setEditForm({
                                public_ip: s.public_ip ?? "",
                                alias: s.name ?? s.id,
                                notes: s.notes ?? "",
                              });
                            }}
                          >
                            <Icon name="edit" size={14} />
                          </button>
                          <button
                            type="button"
                            className="btn-icon !h-8 !w-8 hover:border-signal-danger/40 hover:text-signal-danger"
                            title={t("delete")}
                            aria-label={`${t("delete")}: ${s.id}`}
                            onClick={() => setRemoving(s)}
                          >
                            <Icon name="trash" size={14} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="grid gap-2 p-3 md:hidden">
              {rows.map((s) => (
                <article key={s.id} className="rounded-xl border border-white/5 bg-white/[0.02] p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-medium text-slate-100">{s.id}</p>
                      <p className="mono mt-0.5 text-xs text-slate-400" dir="ltr">
                        {s.public_ip}
                      </p>
                    </div>
                    <span className="badge">
                      {s.role === "iran" ? t("server_role_iran") : t("server_role_foreign")}
                    </span>
                  </div>
                  <dl className="mt-2 grid grid-cols-2 gap-1 text-xs text-slate-400">
                    <div>
                      <dt className="text-2xs text-slate-500">{t("server_status")}</dt>
                      <dd>{s.status ?? "unknown"}</dd>
                    </div>
                    <div>
                      <dt className="text-2xs text-slate-500">{t("server_tunnels")}</dt>
                      <dd className="num">{s.tunnels ?? 0}</dd>
                    </div>
                  </dl>
                  <div className="mt-2 flex gap-1">
                    <button type="button" className="btn-ghost !h-8 !px-2" onClick={() => probe(s)}>
                      <Icon name="diagnostics" size={14} />
                      {t("server_probe")}
                    </button>
                    <button
                      type="button"
                      className="btn-ghost !h-8 !px-2"
                      onClick={() => {
                        setEditing(s);
                        setEditForm({ public_ip: s.public_ip ?? "", alias: s.name ?? s.id, notes: s.notes ?? "" });
                      }}
                    >
                      <Icon name="edit" size={14} />
                      {t("edit")}
                    </button>
                  </div>
                </article>
              ))}
            </div>
          </>
        )}
      </section>

      <Modal
        open={adding}
        title={t("server_add")}
        onClose={() => setAdding(false)}
        footer={
          <>
            <button type="button" className="btn-ghost" onClick={() => setAdding(false)}>
              {t("cancel")}
            </button>
            <button
              type="button"
              className="btn-primary"
              onClick={add}
              disabled={busy || !form.id || !form.public_ip || Boolean(idError) || Boolean(ipError)}
            >
              {busy ? <Spinner small /> : null}
              {t("create")}
            </button>
          </>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("server_id")} hint="iran-1, de-1" error={idError || undefined}>
            <input
              className="field mono"
              dir="ltr"
              autoComplete="off"
              value={form.id}
              onChange={(e) => setForm({ ...form, id: e.target.value.trim() })}
            />
          </Field>
          <Field label={t("server_role")}>
            <select
              className="field"
              value={form.role}
              onChange={(e) => setForm({ ...form, role: e.target.value as "iran" | "foreign" })}
            >
              <option value="iran">{t("server_role_iran")}</option>
              <option value="foreign">{t("server_role_foreign")}</option>
            </select>
          </Field>
          <Field label={t("server_public_ip")} error={ipError || undefined}>
            <input
              className="field mono"
              dir="ltr"
              inputMode="decimal"
              autoComplete="off"
              value={form.public_ip}
              onChange={(e) => setForm({ ...form, public_ip: e.target.value.trim() })}
            />
          </Field>
          <Field label={t("name")}>
            <input className="field" value={form.alias} onChange={(e) => setForm({ ...form, alias: e.target.value })} />
          </Field>
          <Field label={t("server_notes")}>
            <input className="field" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </Field>
        </div>
        <label className="mt-3 flex items-center gap-2 text-sm text-slate-300">
          <input
            type="checkbox"
            checked={form.ssh}
            onChange={(e) => setForm({ ...form, ssh: e.target.checked })}
          />
          {t("server_ssh_enable")}
        </label>
        {form.ssh ? (
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Field label={t("server_ssh_host")} hint={form.public_ip || undefined}>
              <input
                className="field mono"
                dir="ltr"
                value={form.ssh_host}
                onChange={(e) => setForm({ ...form, ssh_host: e.target.value.trim() })}
              />
            </Field>
            <Field label={t("server_ssh_port")}>
              <input
                className="field mono"
                dir="ltr"
                inputMode="numeric"
                value={form.ssh_port}
                onChange={(e) => setForm({ ...form, ssh_port: e.target.value })}
              />
            </Field>
            <Field label={t("server_ssh_user")}>
              <input
                className="field mono"
                dir="ltr"
                value={form.ssh_user}
                onChange={(e) => setForm({ ...form, ssh_user: e.target.value.trim() })}
              />
            </Field>
            <Field label={t("server_ssh_key")} hint="/root/.ssh/id_ed25519">
              <input
                className="field mono"
                dir="ltr"
                value={form.ssh_key}
                onChange={(e) => setForm({ ...form, ssh_key: e.target.value.trim() })}
              />
            </Field>
          </div>
        ) : null}
        <p className="mt-3 text-[11px] text-slate-500">{t("server_delete_hint")}</p>
      </Modal>

      <Modal
        open={!!editing}
        title={`${t("server_edit")} — ${editing?.id ?? ""}`}
        onClose={() => setEditing(null)}
        footer={
          <>
            <button type="button" className="btn-ghost" onClick={() => setEditing(null)}>
              {t("cancel")}
            </button>
            <button type="button" className="btn-primary" onClick={saveEdit} disabled={busy}>
              {busy ? <Spinner small /> : null}
              {t("save")}
            </button>
          </>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("server_public_ip")}>
            <input
              className="field mono"
              dir="ltr"
              value={editForm.public_ip}
              onChange={(e) => setEditForm({ ...editForm, public_ip: e.target.value.trim() })}
            />
          </Field>
          <Field label={t("name")}>
            <input
              className="field"
              value={editForm.alias}
              onChange={(e) => setEditForm({ ...editForm, alias: e.target.value })}
            />
          </Field>
          <Field label={t("server_notes")}>
            <input
              className="field"
              value={editForm.notes}
              onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })}
            />
          </Field>
        </div>
        <p className="mt-3 text-[11px] text-slate-500">{t("server_delete_hint")}</p>
      </Modal>

      <Confirm
        open={!!removing}
        title={`${t("server_delete_title")} — ${removing?.id ?? ""}`}
        message={t("server_delete_hint")}
        onCancel={() => setRemoving(null)}
        onConfirm={remove}
      />
    </div>
  );
}

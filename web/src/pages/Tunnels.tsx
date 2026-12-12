import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api, waitJobDone } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useAsync, type JobController } from "../lib/hooks";
import { Confirm, CopyButton, Empty, ErrorBox, Field, Modal, SkeletonBlock, Spinner, StatusDot } from "../components/ui";
import { Icon } from "../components/icons";

interface Tunnel {
  name: string;
  interface: string;
  local_public_ip?: string;
  remote_public_ip: string;
  local_ip?: string;
  remote_ip?: string;
  subnet?: string;
  mtu: number;
  ttl: number;
  key?: number | null;
  created_at?: string;
  schema_version?: number;
  server_iran?: string;
  server_foreign?: string;
  interface_foreign?: string;
  managed_locally?: boolean;
  live: { service: string; iface: string; iface_foreign?: string | null };
}

interface ServerOption {
  id: string;
  role: "iran" | "foreign";
  public_ip: string;
  ssh_enabled?: boolean;
}

const emptyForm = { name: "", remote_ip: "", local_ip: "", subnet: "", mtu: "", ttl: "" };
const emptyMulti = {
  name: "",
  iran: "",
  foreign: "",
  interface: "",
  foreign_interface: "",
  subnet: "",
  mtu: "",
  ttl: "",
};

export function TunnelsPage({ jobs }: { jobs: JobController }) {
  const { t } = useI18n();
  const list = useAsync(() => api.get<Tunnel[]>("/api/tunnels"), []);
  const servers = useAsync(() => api.get<ServerOption[]>("/api/servers"), []);
  const [creating, setCreating] = useState(false);
  const [mode, setMode] = useState<"simple" | "multi">("multi");
  const [form, setForm] = useState({ ...emptyForm });
  const [multi, setMulti] = useState({ ...emptyMulti });
  const [serverFilter, setServerFilter] = useState("");
  const [editing, setEditing] = useState<Tunnel | null>(null);
  const [editForm, setEditForm] = useState({ remote_ip: "", mtu: "", ttl: "", key: "" });
  const [removing, setRemoving] = useState<Tunnel | null>(null);
  const [script, setScript] = useState<{ name: string; text: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [params, setParams] = useSearchParams();

  const iranServers = (servers.data ?? []).filter((s) => s.role === "iran");
  const foreignServers = (servers.data ?? []).filter((s) => s.role === "foreign");

  // The dashboard's "new tunnel" button lands here with ?new=1.
  useEffect(() => {
    if (params.get("new") !== "1") return;
    setCreating(true);
    params.delete("new");
    setParams(params, { replace: true });
  }, [params, setParams]);

  const nameError =
    form.name && !/^[a-z][a-z0-9-]{1,19}$/.test(form.name)
      ? t("name_rule")
      : form.name.includes("--")
        ? t("name_rule")
        : "";
  const ipError =
    form.remote_ip && !/^(\d{1,3}\.){3}\d{1,3}$/.test(form.remote_ip.trim()) ? t("invalid_ip") : "";

  const reload = () => {
    list.reload();
    servers.reload();
  };

  const visible = (list.data ?? []).filter((tn) => {
    if (!serverFilter) return true;
    return tn.server_iran === serverFilter || tn.server_foreign === serverFilter;
  });

  const multiNameError =
    multi.name && !/^[a-z][a-z0-9-]{1,19}$/.test(multi.name) ? t("name_rule") : "";

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      if (mode === "multi") {
        const job = await jobs.start(
          `${t("new_multi_tunnel")}: ${multi.name}`,
          api.post("/api/mtunnels", {
            name: multi.name,
            iran: multi.iran,
            foreign: multi.foreign,
            ...(multi.interface ? { interface: multi.interface } : {}),
            ...(multi.foreign_interface ? { foreign_interface: multi.foreign_interface } : {}),
            ...(multi.subnet ? { subnet: multi.subnet } : {}),
            ...(multi.mtu ? { mtu: Number(multi.mtu) } : {}),
            ...(multi.ttl ? { ttl: Number(multi.ttl) } : {}),
          }),
          reload,
        );
        if (!job) return;
        setCreating(false);
        setMulti({ ...emptyMulti });
        return;
      }
      const job = await jobs.start(
        `${t("add_tunnel")}: ${form.name}`,
        api.post("/api/tunnels", {
          name: form.name,
          remote_ip: form.remote_ip,
          ...(form.local_ip ? { local_ip: form.local_ip } : {}),
          ...(form.subnet ? { subnet: form.subnet } : {}),
          ...(form.mtu ? { mtu: Number(form.mtu) } : {}),
          ...(form.ttl ? { ttl: Number(form.ttl) } : {}),
        }),
        reload,
      );
      // Keep the form (and what the user typed) when the server refused it.
      if (!job) return;
      setCreating(false);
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
        `${t("edit")}: ${editing.name}`,
        api.patch(`/api/tunnels/${editing.name}`, {
          ...(editForm.remote_ip ? { remote_ip: editForm.remote_ip } : {}),
          ...(editForm.mtu ? { mtu: Number(editForm.mtu) } : {}),
          ...(editForm.ttl ? { ttl: Number(editForm.ttl) } : {}),
          ...(editForm.key ? { key: Number(editForm.key) } : {}),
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

  const remove = async () => {
    if (!removing) return;
    try {
      const path = removing.server_foreign
        ? `/api/mtunnels/${removing.name}`
        : `/api/tunnels/${removing.name}`;
      const job = await jobs.start(`${t("delete")}: ${removing.name}`, api.del(path), reload);
      if (!job) return;
      setRemoving(null);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const showScript = async (tn: Tunnel) => {
    try {
      const job = await jobs.start(`${t("remote_script")}: ${tn.name}`, api.post(`/api/tunnels/${tn.name}/remote-script`), reload);
      if (!job) return;
      const done = await waitJobDone(job.id);
      const result = done.result ?? {};
      setScript({ name: tn.name, text: String(result.text ?? result.url ?? done.error ?? "") });
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const renderActions = (tn: Tunnel) => {
    const multi = Boolean(tn.server_foreign);
    const opBase = multi ? `/api/mtunnels/${tn.name}` : `/api/tunnels/${tn.name}`;
    const foreignServer = (servers.data ?? []).find((s) => s.id === tn.server_foreign);
    return (
    <div className="flex flex-wrap gap-1">
      {(["start", "stop", "restart", "test"] as const).map((op) => (
        <button
          key={op}
          type="button"
          className="btn-icon !h-8 !w-8"
          title={t(op)}
          aria-label={`${t(op)}: ${tn.name}`}
          onClick={() => void jobs.start(`${t(op)}: ${tn.name}`, api.post(`${opBase}/${op}`), reload)}
        >
          <Icon name={op === "test" ? "diagnostics" : op === "restart" ? "refresh" : op === "stop" ? "stop" : "tunnel"} size={14} />
        </button>
      ))}
      {multi && foreignServer?.ssh_enabled ? (
        <button
          type="button"
          className="btn-icon !h-8 !w-8"
          title={t("deploy_foreign")}
          aria-label={`${t("deploy_foreign")}: ${tn.name}`}
          onClick={() =>
            void jobs.start(`${t("deploy_foreign")}: ${tn.name}`, api.post(`${opBase}/deploy`, {}), reload)
          }
        >
          <Icon name="upload" size={14} />
        </button>
      ) : null}
      <button
        type="button"
        className="btn-icon !h-8 !w-8"
        title={t("edit")}
        aria-label={`${t("edit")}: ${tn.name}`}
        onClick={() => {
          setEditing(tn);
          setEditForm({
            remote_ip: tn.remote_public_ip ?? "",
            mtu: String(tn.mtu ?? ""),
            ttl: String(tn.ttl ?? ""),
            key: tn.key != null ? String(tn.key) : "",
          });
        }}
      >
        <Icon name="edit" size={14} />
      </button>
      <button
        type="button"
        className="btn-icon !h-8 !w-8"
        title={t("remote_script")}
        aria-label={`${t("remote_script")}: ${tn.name}`}
        onClick={() => void showScript(tn)}
      >
        <Icon name="terminal" size={14} />
      </button>
      <button
        type="button"
        className="btn-icon !h-8 !w-8 hover:border-signal-danger/40 hover:text-signal-danger"
        title={t("delete")}
        aria-label={`${t("delete")}: ${tn.name}`}
        onClick={() => setRemoving(tn)}
      >
        <Icon name="trash" size={14} />
      </button>
    </div>
    );
  };

  const stateOf = (tn: Tunnel) => ({
    serviceBad: tn.live.service !== "active",
    ifaceBad: tn.live.iface !== "up",
  });

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="eyebrow">{t("nav_group_ops")}</p>
          <h1 className="mt-1 text-xl font-semibold text-slate-100">{t("nav_tunnels")}</h1>
          <p className="mt-1 text-sm text-slate-400">
            <span className="tabular-nums">{visible.length}</span> {t("tunnels_count")}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-icon" onClick={reload} aria-label={t("refresh")} title={t("refresh")}>
            <Icon name="refresh" size={16} />
          </button>
          <button type="button" className="btn-primary" onClick={() => setCreating(true)}>
            <Icon name="plus" size={16} />
            {t("new_tunnel")}
          </button>
        </div>
      </header>

      {error ? <ErrorBox message={error} /> : null}

      {(servers.data ?? []).length ? (
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-xs text-slate-500" htmlFor="server-filter">
            {t("filter_by_server")}
          </label>
          <select
            id="server-filter"
            className="field max-w-[14rem]"
            value={serverFilter}
            onChange={(e) => setServerFilter(e.target.value)}
          >
            <option value="">{t("all_servers")}</option>
            {(servers.data ?? []).map((s) => (
              <option key={s.id} value={s.id}>
                {s.id} ({s.role === "iran" ? t("server_role_iran") : t("server_role_foreign")})
              </option>
            ))}
          </select>
        </div>
      ) : null}

      <section className="card overflow-hidden">
        {list.loading ? (
          <div className="p-4">
            <SkeletonBlock rows={5} />
          </div>
        ) : list.error ? (
          <div className="p-4">
            <ErrorBox message={list.error} onRetry={reload} />
          </div>
        ) : !list.data?.length ? (
          <Empty
            icon="tunnel"
            text={t("no_tunnels")}
            action={
              <button type="button" className="btn-primary" onClick={() => setCreating(true)}>
                <Icon name="plus" size={15} />
                {t("new_tunnel")}
              </button>
            }
          />
        ) : (
          <>
          <div className="hidden table-wrap md:block">
            <table className="tbl">
              <thead>
                <tr>
                  <th>{t("name")}</th>
                  <th>{t("tunnel_iran_server")}</th>
                  <th>{t("tunnel_foreign_server")}</th>
                  <th>{t("interface")}</th>
                  <th>{t("subnet")}</th>
                  <th>{t("remote_ip")}</th>
                  <th className="text-end">{t("mtu")}</th>
                  <th>{t("service")}</th>
                  <th>{t("iface_state")}</th>
                  <th className="text-end">{t("actions")}</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((tn) => {
                  const { serviceBad, ifaceBad } = stateOf(tn);
                  return (
                    <tr key={tn.name}>
                      <td className="font-medium text-slate-100">{tn.name}</td>
                      <td className="mono text-slate-400">{tn.server_iran ?? "—"}</td>
                      <td className="mono text-slate-400">{tn.server_foreign ?? "—"}</td>
                      <td className="mono text-slate-400">
                        {tn.interface}
                        {tn.interface_foreign ? (
                          <span className="text-slate-600"> / {tn.interface_foreign}</span>
                        ) : null}
                      </td>
                      <td className="mono text-slate-400">{tn.subnet}</td>
                      <td className="mono text-slate-300" dir="ltr">
                        {tn.remote_public_ip}
                      </td>
                      <td className="mono num text-end text-slate-400">{tn.mtu}</td>
                      <td>
                        <span className={`inline-flex items-center gap-1.5 text-xs ${serviceBad ? "text-signal-warn" : "text-slate-400"}`}>
                          <StatusDot tone={serviceBad ? "warn" : "good"} />
                          {tn.live.service}
                        </span>
                      </td>
                      <td>
                        <span className={`inline-flex items-center gap-1.5 text-xs ${ifaceBad ? "text-signal-danger" : "text-slate-400"}`}>
                          <StatusDot tone={ifaceBad ? "bad" : "good"} />
                          {tn.live.iface}
                        </span>
                      </td>
                      <td>
                        <div className="flex justify-end">{renderActions(tn)}</div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <ul className="divide-y divide-white/[0.06] md:hidden">
            {visible.map((tn) => {
              const { serviceBad, ifaceBad } = stateOf(tn);
              return (
                <li key={tn.name} className="p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-slate-100">{tn.name}</p>
                      <p className="mono mt-0.5 text-2xs text-slate-500" dir="ltr">
                        {tn.interface}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2 text-2xs">
                      <span className={`inline-flex items-center gap-1 ${serviceBad ? "text-signal-warn" : "text-slate-400"}`}>
                        <StatusDot tone={serviceBad ? "warn" : "good"} />
                        {tn.live.service}
                      </span>
                      <span className={`inline-flex items-center gap-1 ${ifaceBad ? "text-signal-danger" : "text-slate-400"}`}>
                        <StatusDot tone={ifaceBad ? "bad" : "good"} />
                        {tn.live.iface}
                      </span>
                    </div>
                  </div>
                  <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-2xs">
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-500">{t("remote_ip")}</dt>
                      <dd className="mono truncate text-slate-300" dir="ltr">
                        {tn.remote_public_ip}
                      </dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-500">{t("subnet")}</dt>
                      <dd className="mono truncate text-slate-300">{tn.subnet}</dd>
                    </div>
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-500">{t("mtu")}</dt>
                      <dd className="mono num text-slate-300">{tn.mtu}</dd>
                    </div>
                  </dl>
                  <div className="mt-2 flex justify-end">{renderActions(tn)}</div>
                </li>
              );
            })}
          </ul>
          </>
        )}
      </section>

      <Modal
        open={creating}
        title={mode === "multi" ? t("new_multi_tunnel") : t("add_tunnel")}
        onClose={() => setCreating(false)}
        footer={
          <>
            <button type="button" className="btn-ghost" onClick={() => setCreating(false)}>
              {t("cancel")}
            </button>
            <button
              type="button"
              className="btn-primary"
              onClick={create}
              disabled={
                busy ||
                (mode === "multi"
                  ? !multi.name || !multi.iran || !multi.foreign || Boolean(multiNameError)
                  : !form.name || !form.remote_ip || Boolean(nameError) || Boolean(ipError))
              }
            >
              {busy ? <Spinner small /> : null}
              {t("create")}
            </button>
          </>
        }
      >
        <div className="mb-3 inline-flex rounded-lg border border-white/10 p-0.5" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "multi"}
            className={`rounded-md px-3 py-1 text-xs ${mode === "multi" ? "bg-white/10 text-slate-100" : "text-slate-400"}`}
            onClick={() => setMode("multi")}
          >
            {t("new_multi_tunnel")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "simple"}
            className={`rounded-md px-3 py-1 text-xs ${mode === "simple" ? "bg-white/10 text-slate-100" : "text-slate-400"}`}
            onClick={() => setMode("simple")}
          >
            {t("simple_tunnel")}
          </button>
        </div>

        {mode === "multi" ? (
          <>
            {!(iranServers.length && foreignServers.length) ? (
              <p className="mb-3 rounded-lg border border-signal-warn/30 bg-signal-warn/5 p-2 text-xs text-signal-warn">
                {t("no_servers")}
              </p>
            ) : null}
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t("name")} hint="gre-de" error={multiNameError || undefined}>
                <input
                  className="field mono"
                  dir="ltr"
                  autoComplete="off"
                  value={multi.name}
                  onChange={(e) => setMulti({ ...multi, name: e.target.value.trim() })}
                />
              </Field>
              <Field label={t("subnet")} hint={t("optional")}>
                <input
                  className="field mono"
                  dir="ltr"
                  placeholder="10.10.0.0/30"
                  value={multi.subnet}
                  onChange={(e) => setMulti({ ...multi, subnet: e.target.value.trim() })}
                />
              </Field>
              <Field label={t("tunnel_iran_server")}>
                <select
                  className="field"
                  value={multi.iran}
                  onChange={(e) => setMulti({ ...multi, iran: e.target.value })}
                >
                  <option value="">—</option>
                  {iranServers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.id} · {s.public_ip}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t("tunnel_foreign_server")}>
                <select
                  className="field"
                  value={multi.foreign}
                  onChange={(e) => setMulti({ ...multi, foreign: e.target.value })}
                >
                  <option value="">—</option>
                  {foreignServers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.id} · {s.public_ip}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t("interface")} hint={t("auto_if_empty")}>
                <input
                  className="field mono"
                  dir="ltr"
                  value={multi.interface}
                  onChange={(e) => setMulti({ ...multi, interface: e.target.value.trim() })}
                />
              </Field>
              <Field label={t("tunnel_foreign_iface")} hint={t("auto_if_empty")}>
                <input
                  className="field mono"
                  dir="ltr"
                  value={multi.foreign_interface}
                  onChange={(e) => setMulti({ ...multi, foreign_interface: e.target.value.trim() })}
                />
              </Field>
              <Field label={t("mtu")} hint="1390">
                <input
                  className="field mono"
                  dir="ltr"
                  inputMode="numeric"
                  value={multi.mtu}
                  onChange={(e) => setMulti({ ...multi, mtu: e.target.value.trim() })}
                />
              </Field>
              <Field label={t("ttl")} hint="64">
                <input
                  className="field mono"
                  dir="ltr"
                  inputMode="numeric"
                  value={multi.ttl}
                  onChange={(e) => setMulti({ ...multi, ttl: e.target.value.trim() })}
                />
              </Field>
            </div>
          </>
        ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("name")} hint="gre-de, gre-fr" error={nameError || undefined}>
            <input
              className="field mono"
              dir="ltr"
              autoComplete="off"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value.trim() })}
            />
          </Field>
          <Field label={t("remote_ip")} error={ipError || undefined}>
            <input
              className="field mono"
              dir="ltr"
              inputMode="decimal"
              autoComplete="off"
              value={form.remote_ip}
              onChange={(e) => setForm({ ...form, remote_ip: e.target.value.trim() })}
            />
          </Field>
          <Field label={t("local_ip")} hint="auto">
            <input className="field mono" value={form.local_ip} onChange={(e) => setForm({ ...form, local_ip: e.target.value })} />
          </Field>
          <Field label={t("subnet")} hint="auto">
            <input className="field mono" value={form.subnet} onChange={(e) => setForm({ ...form, subnet: e.target.value })} />
          </Field>
          <Field label={t("mtu")}>
            <input className="field mono" value={form.mtu} onChange={(e) => setForm({ ...form, mtu: e.target.value })} />
          </Field>
          <Field label={t("ttl")}>
            <input className="field mono" value={form.ttl} onChange={(e) => setForm({ ...form, ttl: e.target.value })} />
          </Field>
        </div>
        )}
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
            <button type="button" className="btn-primary" onClick={saveEdit} disabled={busy}>
              {busy ? <Spinner small /> : null}
              {t("save")}
            </button>
          </>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("remote_ip")}>
            <input className="field mono" value={editForm.remote_ip} onChange={(e) => setEditForm({ ...editForm, remote_ip: e.target.value })} />
          </Field>
          <Field label={t("mtu")}>
            <input className="field mono" value={editForm.mtu} onChange={(e) => setEditForm({ ...editForm, mtu: e.target.value })} />
          </Field>
          <Field label={t("ttl")}>
            <input className="field mono" value={editForm.ttl} onChange={(e) => setEditForm({ ...editForm, ttl: e.target.value })} />
          </Field>
          <Field label={t("key")} hint="0 = بدون کلید">
            <input className="field mono" value={editForm.key} onChange={(e) => setEditForm({ ...editForm, key: e.target.value })} />
          </Field>
        </div>
        <p className="mt-3 text-[11px] text-slate-500">فیلد خالی = بدون تغییر (همان رفتار منوی CLI).</p>
      </Modal>

      <Modal open={!!script} title={`${t("remote_script")} — ${script?.name ?? ""}`} onClose={() => setScript(null)} wide>
        <div className="mb-2 flex justify-end">
          <CopyButton value={script?.text ?? ""} />
        </div>
        <pre dir="ltr" className="mono max-h-[50vh] overflow-auto rounded-xl bg-black/50 p-3 text-[11.5px] text-slate-300">
          {script?.text || "…"}
        </pre>
      </Modal>

      <Confirm
        open={!!removing}
        title={`${t("delete")} — ${removing?.name ?? ""}`}
        message={`${t("confirm_delete")} (${removing?.name ?? ""})`}
        onCancel={() => setRemoving(null)}
        onConfirm={remove}
      />
    </div>
  );
}

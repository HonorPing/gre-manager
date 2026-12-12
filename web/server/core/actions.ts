/**
 * Named handlers: every one maps to exactly one CLI invocation.
 *
 * Why argv + a fixed stdin script instead of re-implementing the logic:
 * the CLI is the single source of truth. Its mutating commands read their
 * answers from stdin, so a deterministic answer script reuses the *same*
 * validated code path from a browser with no duplicated business logic and
 * no shell string built out of request data.
 */
export interface CliAction {
  /** Stable identifier used in jobs, audit log and idempotency keys. */
  id: string;
  args: string[];
  stdin?: string[];
  /** Human readable summary stored with the job (no secrets). */
  summary: string;
}

export interface TunnelCreateInput {
  name: string;
  remoteIp: string;
  localIp?: string | undefined;
  subnet?: string | undefined;
  mtu?: number | undefined;
  ttl?: number | undefined;
  key?: number | undefined;
  noStart?: boolean;
  noFirewall?: boolean;
}

export interface TunnelUpdateInput {
  remoteIp?: string | undefined;
  mtu?: number | undefined;
  ttl?: number | undefined;
  key?: number | null | undefined;
}

export interface PanelInput {
  name: string;
  host: string;
  port?: number | undefined;
  basePath?: string | undefined;
  scheme?: "http" | "https" | undefined;
  username?: string | undefined;
  password?: string | undefined;
  apiToken?: string | undefined;
  insecure?: boolean | undefined;
  role?: "iran" | "foreign" | undefined;
  publicIp?: string | undefined;
  greTunnel?: string | undefined;
}

export interface PanelUpdateInput {
  host?: string | undefined;
  port?: number | undefined;
  basePath?: string | undefined;
  scheme?: string | undefined;
  username?: string | undefined;
  password?: string | undefined;
  apiToken?: string | undefined;
  insecure?: boolean | undefined;
  role?: string | undefined;
  publicIp?: string | undefined;
}

export interface InboundCreateInput {
  name: string;
  panel: string;
  port?: number | undefined;
  network?: string | undefined;
  targetAddress?: string | undefined;
  targetPort?: number | undefined;
  tunnel?: string | undefined;
  followRedirect?: boolean | undefined;
}

export interface VlessCreateInput {
  name: string;
  panel: string;
  port?: number | undefined;
  network?: string | undefined;
  security?: "none" | "tls" | undefined;
  flow?: string | undefined;
  sni?: string | undefined;
  uuid?: string | undefined;
}

export interface OutboundCreateInput {
  link: string;
  tunnel: string;
  panel: string;
  tag?: string | undefined;
  noApply?: boolean;
}

export interface RouteAddInput {
  panel: string;
  inboundTag: string;
  outboundTag: string;
  ruleTag?: string | undefined;
}

export interface MappingCreateInput {
  name: string;
  tunnel: string;
  panel: string;
  inbound: string;
  outbound: string;
  remoteService?: number | undefined;
  description?: string | undefined;
}

export interface ServerCreateInput {
  id: string;
  role: "iran" | "foreign";
  publicIp: string;
  alias?: string | undefined;
  notes?: string | undefined;
  sshHost?: string | undefined;
  sshPort?: number | undefined;
  sshUser?: string | undefined;
  sshKey?: string | undefined;
}

export interface ServerUpdateInput {
  publicIp?: string | undefined;
  alias?: string | undefined;
  notes?: string | undefined;
  sshHost?: string | undefined;
  sshPort?: number | undefined;
  sshUser?: string | undefined;
  sshKey?: string | undefined;
  sshEnabled?: boolean | undefined;
}

export interface MultiTunnelCreateInput {
  name: string;
  iran: string;
  foreign: string;
  iface?: string | undefined;
  foreignIface?: string | undefined;
  subnet?: string | undefined;
  mtu?: number | undefined;
  ttl?: number | undefined;
  key?: number | undefined;
  noStart?: boolean;
  noFirewall?: boolean;
}

function push(argv: string[], flag: string, value: string | number | boolean | undefined | null): string[] {
  if (value === undefined || value === null || value === "") return argv;
  argv.push(flag, String(value));
  return argv;
}

/** Answers used by delete-style commands: the target selection is already the
 *  record name, so "1" picks the only entry and the rest confirm the steps. */
const CONFIRM_SCRIPT = ["1", "y", "y", "y"];

export const actions = {
  /* ---------------- GRE tunnels ---------------- */
  createTunnel(i: TunnelCreateInput): CliAction {
    const args = ["add"];
    push(args, "--name", i.name);
    push(args, "--remote-ip", i.remoteIp);
    push(args, "--local-ip", i.localIp);
    push(args, "--subnet", i.subnet);
    push(args, "--mtu", i.mtu);
    push(args, "--ttl", i.ttl);
    push(args, "--key", i.key);
    if (i.noStart) args.push("--no-start");
    if (i.noFirewall) args.push("--no-firewall");
    args.push("-y");
    return { id: "tunnel.create", args, summary: `ایجاد تونل ${i.name} → ${i.remoteIp}` };
  },

  updateTunnel(name: string, i: TunnelUpdateInput): CliAction {
    // Order fixed by modules/gre/manage.sh edit: remote, mtu, ttl, key.
    // An empty answer keeps the stored value.
    const stdin = [
      i.remoteIp ?? "",
      i.mtu === undefined ? "" : String(i.mtu),
      i.ttl === undefined ? "" : String(i.ttl),
      i.key === undefined || i.key === null ? "" : String(i.key),
    ];
    return { id: "tunnel.update", args: ["edit", name], stdin, summary: `ویرایش تونل ${name}` };
  },

  deleteTunnel(name: string): CliAction {
    return { id: "tunnel.delete", args: ["delete", name], stdin: CONFIRM_SCRIPT, summary: `حذف تونل ${name}` };
  },

  startTunnel(name: string): CliAction {
    return { id: "tunnel.start", args: ["start", name], summary: `راه‌اندازی تونل ${name}` };
  },
  stopTunnel(name: string): CliAction {
    return { id: "tunnel.stop", args: ["stop", name], summary: `توقف تونل ${name}` };
  },
  restartTunnel(name: string): CliAction {
    return { id: "tunnel.restart", args: ["restart", name], summary: `ری‌استارت تونل ${name}` };
  },
  testTunnel(name: string): CliAction {
    return { id: "tunnel.test", args: ["test", name], summary: `تست تونل ${name}` };
  },

  /* ---------------- 3x-ui panels ---------------- */
  createPanel(i: PanelInput): CliAction {
    const args = ["panel", "add"];
    push(args, "--name", i.name);
    push(args, "--host", i.host);
    push(args, "--port", i.port);
    push(args, "--base-path", i.basePath);
    push(args, "--scheme", i.scheme);
    push(args, "--username", i.username);
    push(args, "--password", i.password);
    push(args, "--api-token", i.apiToken);
    push(args, "--insecure", i.insecure === undefined ? undefined : String(i.insecure));
    push(args, "--role", i.role);
    push(args, "--public-ip", i.publicIp);
    push(args, "--gre-tunnel", i.greTunnel);
    args.push("-y");
    return { id: "panel.create", args, summary: `افزودن پنل ${i.name} (${i.host})` };
  },

  updatePanel(name: string, i: PanelUpdateInput): CliAction {
    // modules/xui/panel.sh edit: host, port, base, scheme, user, pass, token,
    // insecure, role, public_ip - empty keeps the current value.
    const stdin = [
      i.host ?? "",
      i.port === undefined ? "" : String(i.port),
      i.basePath ?? "",
      i.scheme ?? "",
      i.username ?? "",
      i.password ?? "",
      i.apiToken ?? "",
      i.insecure === undefined ? "" : String(i.insecure),
      i.role ?? "",
      i.publicIp ?? "",
    ];
    return { id: "panel.update", args: ["panel", "edit", name], stdin, summary: `ویرایش پنل ${name}` };
  },

  deletePanel(name: string): CliAction {
    return { id: "panel.delete", args: ["panel", "delete", name], stdin: ["y"], summary: `حذف پنل ${name}` };
  },
  testPanel(name: string): CliAction {
    return { id: "panel.test", args: ["panel", "test", name], summary: `تست اتصال پنل ${name}` };
  },

  /* ---------------- Tunnel inbounds ---------------- */
  createInbound(i: InboundCreateInput): CliAction {
    const args = ["tunnel", "add"];
    push(args, "--panel", i.panel);
    push(args, "--name", i.name);
    push(args, "--port", i.port);
    push(args, "--network", i.network);
    push(args, "--target-address", i.targetAddress);
    push(args, "--target-port", i.targetPort);
    push(args, "--tunnel", i.tunnel);
    push(args, "--follow-redirect", i.followRedirect === undefined ? undefined : String(i.followRedirect));
    return { id: "inbound.create", args, summary: `ساخت Tunnel Inbound ${i.name} روی ${i.panel}` };
  },

  updateInbound(name: string, i: { targetAddress?: string; targetPort?: number }): CliAction {
    const stdin = [i.targetAddress ?? "", i.targetPort === undefined ? "" : String(i.targetPort)];
    return { id: "inbound.update", args: ["tunnel", "edit", name], stdin, summary: `ویرایش inbound ${name}` };
  },

  deleteInbound(name: string): CliAction {
    return { id: "inbound.delete", args: ["tunnel", "delete", name], stdin: ["y"], summary: `حذف inbound ${name}` };
  },

  /* ---------------- VLESS ---------------- */
  createVless(i: VlessCreateInput): CliAction {
    const args = ["vless", "add"];
    push(args, "--panel", i.panel);
    push(args, "--name", i.name);
    push(args, "--port", i.port);
    push(args, "--network", i.network);
    push(args, "--security", i.security);
    push(args, "--flow", i.flow);
    push(args, "--uuid", i.uuid);
    push(args, "--sni", i.sni);
    return { id: "vless.create", args, summary: `ساخت VLESS ${i.name} روی ${i.panel}` };
  },

  deleteVless(name: string): CliAction {
    return { id: "vless.delete", args: ["vless", "delete", name], stdin: ["y"], summary: `حذف VLESS ${name}` };
  },

  /* ---------------- Outbounds ---------------- */
  createOutbound(i: OutboundCreateInput): CliAction {
    const args = ["outbound", "add"];
    push(args, "--link", i.link);
    push(args, "--tunnel", i.tunnel);
    push(args, "--panel", i.panel);
    push(args, "--tag", i.tag);
    if (i.noApply) args.push("--no-apply");
    // The add flow always asks for a final confirmation (outbound.sh:282).
    return { id: "outbound.create", args, stdin: ["y"], summary: `افزودن outbound از لینک روی ${i.panel}` };
  },

  deleteOutbound(tag: string): CliAction {
    return { id: "outbound.delete", args: ["outbound", "delete", tag], stdin: ["y"], summary: `حذف outbound ${tag}` };
  },

  /* ---------------- Routing ---------------- */
  addRoute(i: RouteAddInput): CliAction {
    const args = ["route", "add"];
    push(args, "--panel", i.panel);
    push(args, "--inbound-tag", i.inboundTag);
    push(args, "--outbound-tag", i.outboundTag);
    push(args, "--rule-tag", i.ruleTag);
    return { id: "route.add", args, summary: `راه‌اندازی routing ${i.inboundTag} → ${i.outboundTag}` };
  },

  deleteRoute(panel: string, ruleTag: string): CliAction {
    const args = ["route", "delete"];
    push(args, "--panel", panel);
    push(args, "--rule-tag", ruleTag);
    return { id: "route.delete", args, stdin: ["y"], summary: `حذف قاعده ${ruleTag} از ${panel}` };
  },

  setRouteDestination(panel: string, ruleTag: string, address: string, port?: number): CliAction {
    const args = ["route", "destination"];
    push(args, "--panel", panel);
    push(args, "--rule-tag", ruleTag);
    push(args, "--address", address);
    push(args, "--port", port);
    return { id: "route.destination", args, summary: `تغییر مقصد قاعده ${ruleTag}` };
  },

  checkRoute(panel: string): CliAction {
    // dispatcher: route check <panel> (positional)
    return { id: "route.check", args: ["route", "check", panel], summary: `بررسی routing روی ${panel}` };
  },

  listRoutes(panel: string): CliAction {
    return { id: "route.list", args: ["route", "list", panel], summary: `لیست routing روی ${panel}` };
  },

  /* ---------------- Mappings ---------------- */
  createMapping(i: MappingCreateInput): CliAction {
    const args = ["map", "add"];
    push(args, "--name", i.name);
    push(args, "--tunnel", i.tunnel);
    push(args, "--panel", i.panel);
    push(args, "--inbound", i.inbound);
    push(args, "--outbound", i.outbound);
    push(args, "--remote-service", i.remoteService);
    push(args, "--description", i.description);
    args.push("-y");
    return {
      id: "mapping.create",
      args,
      stdin: ["y"],
      summary: `ساخت mapping ${i.name} (${i.inbound} → ${i.remoteService ?? "?"})`,
    };
  },

  deleteMapping(name: string): CliAction {
    return { id: "mapping.delete", args: ["map", "delete", name], stdin: ["y", "y"], summary: `حذف mapping ${name}` };
  },
  testMapping(name: string): CliAction {
    return { id: "mapping.test", args: ["map", "test", name], summary: `تست mapping ${name}` };
  },
  testAllMappings(): CliAction {
    return { id: "mapping.test-all", args: ["map", "all-test"], summary: "تست همه mappingها" };
  },

  /* ---------------- Diagnostics ---------------- */
  diagTunnel(name: string): CliAction {
    return { id: "diag.tunnel", args: ["test", name], summary: `تشخیص تونل ${name}` };
  },
  diagAllTunnels(): CliAction {
    return { id: "diag.tunnels", args: ["test"], summary: "تشخیص همه تونل‌ها" };
  },
  diagPanel(name: string): CliAction {
    return { id: "diag.panel", args: ["diag", name], summary: `عیب‌یابی پنل ${name}` };
  },
  diagSystem(): CliAction {
    return { id: "diag.system", args: ["status"], summary: "وضعیت کلی سیستم" };
  },

  /* ---------------- Backup ---------------- */
  backupCreate(): CliAction {
    // dispatcher: backup  (reason is fixed to "manual" inside the CLI)
    return { id: "backup.create", args: ["backup"], summary: "پشتیبان‌گیری" };
  },
  backupRestore(file: string): CliAction {
    return { id: "backup.restore", args: ["restore", file], stdin: ["y"], summary: `بازگردانی ${file}` };
  },

  /* ---------------- سرورها و تونل چندسروری ---------------- */
  serverAdd(i: ServerCreateInput): CliAction {
    const args = ["server", "add", "--id", i.id, "--role", i.role, "--public-ip", i.publicIp];
    push(args, "--alias", i.alias);
    push(args, "--notes", i.notes);
    if (i.sshHost) {
      args.push("--ssh-host", i.sshHost);
      push(args, "--ssh-port", i.sshPort ?? 22);
      push(args, "--ssh-user", i.sshUser ?? "root");
      push(args, "--ssh-key", i.sshKey);
    }
    return { id: "server.add", args, summary: `افزودن سرور ${i.id} (${i.role} ${i.publicIp})` };
  },

  serverUpdate(id: string, i: ServerUpdateInput): CliAction {
    const args = ["server", "edit", id];
    push(args, "--public-ip", i.publicIp);
    push(args, "--alias", i.alias);
    push(args, "--notes", i.notes);
    push(args, "--ssh-host", i.sshHost);
    push(args, "--ssh-port", i.sshPort);
    push(args, "--ssh-user", i.sshUser);
    push(args, "--ssh-key", i.sshKey);
    if (i.sshEnabled === false) args.push("--no-ssh");
    if (i.sshEnabled === true && !i.sshHost) args.push("--ssh");
    return { id: "server.update", args, summary: `ویرایش سرور ${id}` };
  },

  serverDelete(id: string): CliAction {
    return { id: "server.delete", args: ["server", "delete", id, "-y"], summary: `حذف سرور ${id}` };
  },

  serverProbe(id: string): CliAction {
    return { id: "server.probe", args: ["server", "probe", id], summary: `بررسی سرور ${id}` };
  },

  createMultiTunnel(i: MultiTunnelCreateInput): CliAction {
    const args = ["mtunnel", "create", "--name", i.name, "--iran", i.iran, "--foreign", i.foreign];
    push(args, "--interface", i.iface);
    push(args, "--foreign-interface", i.foreignIface);
    push(args, "--subnet", i.subnet);
    push(args, "--mtu", i.mtu);
    push(args, "--ttl", i.ttl);
    push(args, "--key", i.key);
    if (i.noStart) args.push("--no-start");
    if (i.noFirewall) args.push("--no-firewall");
    args.push("-y");
    return {
      id: "mtunnel.create",
      args,
      summary: `ایجاد تونل چندسروری ${i.name} (${i.iran} → ${i.foreign})`,
    };
  },

  multiTunnelOp(name: string, op: "start" | "stop" | "restart" | "test"): CliAction {
    return { id: `mtunnel.${op}`, args: ["mtunnel", op, name], summary: `${op} تونل ${name}` };
  },

  deleteMultiTunnel(name: string): CliAction {
    return { id: "mtunnel.delete", args: ["mtunnel", "delete", name, "-y"], summary: `حذف تونل ${name}` };
  },

  deployMultiTunnel(name: string): CliAction {
    return { id: "mtunnel.deploy", args: ["mtunnel", "deploy", name, "-y"], summary: `اجرای سمت خارجی ${name}` };
  },

  /* ---------------- Panel-side helpers ---------------- */
  listPanelInbounds(panel: string): CliAction {
    return { id: "panel.inbounds", args: ["panel", "show", panel], summary: `نمایش وضعیت پنل ${panel}` };
  },
  generateRemoteScript(name: string): CliAction {
    return { id: "tunnel.remote-script", args: ["remote", name, "--print"], summary: `تولید اسکریپت سرور خارج ${name}` };
  },
  vlessLink(name: string): CliAction {
    return { id: "vless.link", args: ["vless", "link", name], summary: `لینک VLESS ${name}` };
  },
};

export type ActionName = keyof typeof actions;

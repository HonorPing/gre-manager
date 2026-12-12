import type { FastifyInstance } from "fastify";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { config, paths } from "../config.ts";
import { errors } from "../errors.ts";
import { effectiveConfig, ifaceState, redactPanel, store, unitStates } from "../core/store.ts";
import { z } from "zod";

const nameParam = z.object({ name: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/) });
const serverParam = z.object({ id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/) });

function readTrim(file: string): string | null {
  try {
    return fs.readFileSync(file, "utf8").trim();
  } catch {
    return null;
  }
}

export function cliVersion(): string {
  const bin = process.env.GM_BIN ?? "";
  const candidates = [
    process.env.GM_HOME ? path.join(process.env.GM_HOME, "VERSION") : "",
    bin ? path.resolve(path.dirname(bin), "VERSION") : "",
    bin ? path.resolve(path.dirname(bin), "../lib/gre-manager/VERSION") : "",
    "/usr/local/lib/gre-manager/VERSION",
    path.resolve(process.cwd(), "../VERSION"),
    path.resolve(process.cwd(), "VERSION"),
  ].filter(Boolean);
  for (const c of candidates) {
    const v = readTrim(c);
    if (v && /^\d+\.\d+\.\d+/.test(v)) return v.split("\n")[0]!;
  }
  return "unknown";
}

export async function registerInventoryRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/system/info", async () => {
    const tunnels = await store.listTunnels();
    const panels = await store.listPanels();
    const inbounds = await store.listInbounds();
    const outbounds = await store.listOutbounds();
    const mappings = await store.listMappings();
    const units = await unitStates(tunnels.map((t) => `gre-${t.name}.service`));
    return {
      data: {
        hostname: os.hostname(),
        kernel: os.release(),
        uptime_s: Math.round(os.uptime()),
        cli_version: cliVersion(),
        web_version: config.version,
        node_version: process.version,
        listen: `${config.host}:${config.port}`,
        public_url: config.publicUrl || null,
        ip_forward: readTrim("/proc/sys/net/ipv4/ip_forward"),
        gre_module: fs.existsSync("/proc/net/gre") || fs.existsSync("/sys/module/ip_gre"),
        etc: paths.etc,
        counts: {
          tunnels: tunnels.length,
          tunnels_up: [...units.entries()].filter(([, s]) => s.active === "active").length,
          servers: (await store.listServers()).length,
          servers_iran: (await store.listServers()).filter((s) => s.role === "iran").length,
          servers_foreign: (await store.listServers()).filter((s) => s.role === "foreign").length,
          panels: panels.length,
          inbounds: inbounds.length,
          outbounds: outbounds.length,
          mappings: mappings.length,
        },
        config: await effectiveConfig(),
      },
    };
  });

  app.get("/api/tunnels", async () => {
    const tunnels = await store.listTunnels();
    const cfg = await effectiveConfig();
    const units = await unitStates(tunnels.map((t) => `gre-${t.name}.service`));
    return {
      data: tunnels.map((t) => ({
        ...t,
        live: {
          service: units.get(`gre-${t.name}.service`)?.active ?? "unknown",
          iface: ifaceState(t.interface),
          iface_foreign: t.interface_foreign ? ifaceState(t.interface_foreign) : null,
        },
        defaults: { mtu: cfg.mtu, ttl: cfg.ttl },
      })),
    };
  });

  /* ---------- سرورها و توپولوژی (همان فایل‌های CLI) ---------- */

  const serverSummary = async () => {
    const servers = await store.listServers();
    const tunnels = await store.listTunnels();
    return servers.map((s) => {
      const id = s.id ?? s.name;
      const attached = tunnels.filter((t) => t.server_iran === id || t.server_foreign === id);
      const isLocal = tunnels.some((t) => t.server_iran === id && t.managed_locally !== false);
      return {
        ...s,
        id,
        tunnels: attached.length,
        tunnels_up: attached.filter((t) => t.status === "active").length,
        local: isLocal || s.status === "local",
        ssh_enabled: Boolean(s.ssh?.enabled),
      };
    });
  };

  app.get("/api/servers", async () => {
    const servers = await serverSummary();
    servers.sort((a, b) => (a.role === b.role ? a.id.localeCompare(b.id) : a.role === "iran" ? -1 : 1));
    return { data: servers, meta: { count: servers.length } };
  });

  app.get("/api/servers/:id", async (req) => {
    const { id } = serverParam.parse(req.params);
    const servers = await serverSummary();
    const found = servers.find((s) => s.id === id);
    if (!found) throw errors.notFound(`سرور ${id}`);
    const tunnels = (await store.listTunnels()).filter(
      (t) => t.server_iran === id || t.server_foreign === id,
    );
    return { data: { ...found, tunnels_detail: tunnels } };
  });

  app.get("/api/topology", async () => {
    const servers = await store.listServers();
    const tunnels = await store.listTunnels();
    const ids = new Set(servers.map((s) => s.id ?? s.name));
    const edges = tunnels.map((t) => ({
      tunnel: t.name,
      iran: t.server_iran ?? null,
      foreign: t.server_foreign ?? null,
      subnet: t.subnet ?? null,
      status: t.status ?? "unknown",
      service: t.interface ? ifaceState(t.interface) : null,
      managed_locally: t.managed_locally !== false,
    }));
    const orphan_edges = edges.filter((e) => e.iran && e.foreign && (!ids.has(e.iran) || !ids.has(e.foreign)));
    return {
      data: {
        servers: servers.map((s) => ({
          id: s.id ?? s.name,
          name: s.name,
          role: s.role,
          public_ip: s.public_ip,
          status: s.status ?? "unknown",
          os: s.os ?? null,
        })),
        tunnels: edges,
        orphans: orphan_edges.length,
      },
    };
  });

  app.get("/api/tunnels/:name", async (req) => {
    const { name } = nameParam.parse(req.params);
    const t = await store.getTunnel(name);
    if (!t) throw errors.notFound(`تونل ${name}`);
    const units = await unitStates([`gre-${name}.service`]);
    return {
      data: { ...t, live: { service: units.get(`gre-${name}.service`)?.active ?? "unknown", iface: ifaceState(t.interface) } },
    };
  });

  app.get("/api/panels", async () => {
    const panels = await store.listPanels();
    return {
      data: panels.map((p) => ({ ...redactPanel(p), linked_inbounds: 0 })),
    };
  });

  app.get("/api/panels/:name", async (req) => {
    const { name } = nameParam.parse(req.params);
    const p = await store.getPanel(name);
    if (!p) throw errors.notFound(`پنل ${name}`);
    return { data: redactPanel(p) };
  });

  app.get("/api/inbounds", async () => {
    return { data: await store.listInbounds() };
  });

  app.get("/api/inbounds/:name", async (req) => {
    const { name } = nameParam.parse(req.params);
    const rec = await store.getInbound(name);
    if (!rec) throw errors.notFound(`inbound ${name}`);
    return { data: rec };
  });

  app.get("/api/vless", async () => {
    const recs = await store.listInbounds();
    return { data: recs.filter((r) => (r.protocol ?? r.kind ?? "").toString().includes("vless")) };
  });

  app.get("/api/vless/:name", async (req) => {
    const { name } = nameParam.parse(req.params);
    const rec = await store.getInbound(name);
    if (!rec) throw errors.notFound(`VLESS ${name}`);
    return { data: rec };
  });

  app.get("/api/outbounds", async () => {
    return { data: await store.listOutbounds() };
  });

  app.get("/api/outbounds/:name", async (req) => {
    const { name } = nameParam.parse(req.params);
    const rec = await store.getOutbound(name);
    if (!rec) throw errors.notFound(`outbound ${name}`);
    return { data: rec };
  });

  app.get("/api/mappings", async () => {
    return { data: await store.listMappings() };
  });

  app.get("/api/mappings/:name", async (req) => {
    const { name } = nameParam.parse(req.params);
    const rec = await store.getMapping(name);
    if (!rec) throw errors.notFound(`mapping ${name}`);
    return { data: rec };
  });

  app.get("/api/overview", async () => {
    const [tunnels, panels, inbounds, outbounds, mappings, servers, cfg] = await Promise.all([
      store.listTunnels(),
      store.listPanels(),
      store.listInbounds(),
      store.listOutbounds(),
      store.listMappings(),
      store.listServers(),
      effectiveConfig(),
    ]);
    const units = await unitStates(tunnels.map((t) => `gre-${t.name}.service`));
    const tunnelsUp = tunnels.filter((t) => units.get(`gre-${t.name}.service`)?.active === "active").length;
    return {
      data: {
        counts: {
          tunnels: tunnels.length,
          tunnels_up: tunnelsUp,
          panels: panels.length,
          panels_by_role: {
            iran: panels.filter((p) => p.role === "iran").length,
            foreign: panels.filter((p) => p.role === "foreign").length,
          },
          inbounds: inbounds.length,
          vless: inbounds.filter((r) => String(r.protocol ?? r.kind ?? "").includes("vless")).length,
          outbounds: outbounds.length,
          mappings: mappings.length,
          servers: servers.length,
          servers_iran: servers.filter((s) => s.role === "iran").length,
          servers_foreign: servers.filter((s) => s.role === "foreign").length,
        },
        tunnels: tunnels.map((t) => ({
          name: t.name,
          interface: t.interface,
          remote: t.remote_public_ip,
          service: units.get(`gre-${t.name}.service`)?.active ?? "unknown",
          iface: ifaceState(t.interface),
        })),
        config: cfg,
        host: { hostname: os.hostname(), uptime_s: Math.round(os.uptime()), kernel: os.release() },
      },
    };
  });
}

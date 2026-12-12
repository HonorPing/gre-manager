import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { actions } from "../core/actions.ts";
import { store } from "../core/store.ts";
import { errors } from "../errors.ts";
import { enqueue, replayJob } from "./helpers.ts";
import {
  inboundCreateSchema,
  inboundUpdateSchema,
  mappingCreateSchema,
  outboundCreateSchema,
  panelCreateSchema,
  panelUpdateSchema,
  routeAddSchema,
  routeDeleteSchema,
  routeDestinationSchema,
  tunnelCreateSchema,
  tunnelUpdateSchema,
  vlessCreateSchema,
} from "../schemas.ts";

const nameParam = z.object({ name: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/) });
const opParam = z.object({
  name: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/),
  op: z.enum(["start", "stop", "restart", "test"]),
});

async function mustTunnel(name: string) {
  const t = await store.getTunnel(name);
  if (!t) throw errors.notFound(`تونل ${name}`);
  return t;
}
async function mustPanel(name: string) {
  const p = await store.getPanel(name);
  if (!p) throw errors.notFound(`پنل ${name}`);
  return p;
}

export async function registerActionRoutes(app: FastifyInstance): Promise<void> {
  /* ---------- GRE tunnels ---------- */
  app.post("/api/tunnels", async (req, reply) => {
    const body = tunnelCreateSchema.parse(req.body);
    const replay = await replayJob(req);
    if (replay) {
      reply.code(200);
      return { data: { job: replay } };
    }
    if (await store.getTunnel(body.name)) throw errors.conflict(`تونل ${body.name} از قبل وجود دارد.`);
    const { job, replayed } = await enqueue(
      req,
      actions.createTunnel({
        name: body.name,
        remoteIp: body.remote_ip,
        localIp: body.local_ip,
        subnet: body.subnet,
        mtu: body.mtu,
        ttl: body.ttl,
        key: body.key,
        noStart: body.no_start ?? false,
        noFirewall: body.no_firewall ?? false,
      }),
      body.name,
    );
    reply.code(replayed ? 200 : 202);
    return { data: { job } };
  });

  app.patch("/api/tunnels/:name", async (req, reply) => {
    const { name } = nameParam.parse(req.params);
    await mustTunnel(name);
    const body = tunnelUpdateSchema.parse(req.body);
    const { job, replayed } = await enqueue(
      req,
      actions.updateTunnel(name, {
        remoteIp: body.remote_ip,
        mtu: body.mtu,
        ttl: body.ttl,
        key: body.key,
      }),
      name,
    );
    reply.code(replayed ? 200 : 202);
    return { data: { job } };
  });

  app.delete("/api/tunnels/:name", async (req, reply) => {
    const { name } = nameParam.parse(req.params);
    await mustTunnel(name);
    const { job, replayed } = await enqueue(req, actions.deleteTunnel(name), name);
    reply.code(replayed ? 200 : 202);
    return { data: { job } };
  });

  app.post("/api/tunnels/:name/:op", async (req, reply) => {
    const { name, op } = opParam.parse(req.params);
    await mustTunnel(name);
    const action =
      op === "start"
        ? actions.startTunnel(name)
        : op === "stop"
          ? actions.stopTunnel(name)
          : op === "restart"
            ? actions.restartTunnel(name)
            : actions.testTunnel(name);
    const { job, replayed } = await enqueue(req, action, name);
    reply.code(replayed ? 200 : 202);
    return { data: { job } };
  });

  app.post("/api/tunnels/:name/remote-script", async (req, reply) => {
    const { name } = nameParam.parse(req.params);
    await mustTunnel(name);
    const { job } = await enqueue(req, actions.generateRemoteScript(name), name);
    reply.code(202);
    return { data: { job } };
  });

  /* ---------- 3x-ui panels ---------- */
  app.post("/api/panels", async (req, reply) => {
    const body = panelCreateSchema.parse(req.body);
    const replay = await replayJob(req);
    if (replay) {
      reply.code(200);
      return { data: { job: replay } };
    }
    if (await store.getPanel(body.name)) throw errors.conflict(`پنل ${body.name} از قبل وجود دارد.`);
    const { job, replayed } = await enqueue(
      req,
      actions.createPanel({
        name: body.name,
        host: body.host,
        port: body.port,
        basePath: body.base_path,
        scheme: body.scheme,
        username: body.username,
        password: body.password,
        apiToken: body.api_token,
        insecure: body.insecure,
        role: body.role,
        publicIp: body.public_ip,
        greTunnel: body.gre_tunnel,
      }),
      body.name,
    );
    reply.code(replayed ? 200 : 202);
    return { data: { job } };
  });

  app.patch("/api/panels/:name", async (req, reply) => {
    const { name } = nameParam.parse(req.params);
    await mustPanel(name);
    const body = panelUpdateSchema.parse(req.body);
    const { job, replayed } = await enqueue(
      req,
      actions.updatePanel(name, {
        host: body.host,
        port: body.port,
        basePath: body.base_path,
        scheme: body.scheme,
        username: body.username,
        password: body.password,
        apiToken: body.api_token,
        insecure: body.insecure,
        role: body.role,
        publicIp: body.public_ip,
      }),
      name,
    );
    reply.code(replayed ? 200 : 202);
    return { data: { job } };
  });

  app.delete("/api/panels/:name", async (req, reply) => {
    const { name } = nameParam.parse(req.params);
    await mustPanel(name);
    const { job, replayed } = await enqueue(req, actions.deletePanel(name), name);
    reply.code(replayed ? 200 : 202);
    return { data: { job } };
  });

  app.post("/api/panels/:name/test", async (req, reply) => {
    const { name } = nameParam.parse(req.params);
    await mustPanel(name);
    const { job } = await enqueue(req, actions.testPanel(name), name);
    reply.code(202);
    return { data: { job } };
  });

  app.post("/api/panels/:name/inbounds", async (req, reply) => {
    const { name } = nameParam.parse(req.params);
    await mustPanel(name);
    const { job } = await enqueue(req, actions.listPanelInbounds(name), name);
    reply.code(202);
    return { data: { job } };
  });

  /* ---------- Tunnel inbounds ---------- */
  app.post("/api/inbounds", async (req, reply) => {
    const body = inboundCreateSchema.parse(req.body);
    await mustPanel(body.panel);
    if (body.tunnel && !(await store.getTunnel(body.tunnel))) throw errors.notFound(`تونل ${body.tunnel}`);
    const { job, replayed } = await enqueue(
      req,
      actions.createInbound({
        name: body.name,
        panel: body.panel,
        port: body.port,
        network: body.network,
        targetAddress: body.target_address,
        targetPort: body.target_port,
        tunnel: body.tunnel,
        followRedirect: body.follow_redirect,
      }),
      body.name,
    );
    reply.code(replayed ? 200 : 202);
    return { data: { job } };
  });

  app.patch("/api/inbounds/:name", async (req, reply) => {
    const { name } = nameParam.parse(req.params);
    if (!(await store.getInbound(name))) throw errors.notFound(`inbound ${name}`);
    const body = inboundUpdateSchema.parse(req.body);
    const { job, replayed } = await enqueue(
      req,
      actions.updateInbound(name, { targetAddress: body.target_address, targetPort: body.target_port }),
      name,
    );
    reply.code(replayed ? 200 : 202);
    return { data: { job } };
  });

  app.delete("/api/inbounds/:name", async (req, reply) => {
    const { name } = nameParam.parse(req.params);
    if (!(await store.getInbound(name))) throw errors.notFound(`inbound ${name}`);
    const { job, replayed } = await enqueue(req, actions.deleteInbound(name), name);
    reply.code(replayed ? 200 : 202);
    return { data: { job } };
  });

  /* ---------- VLESS ---------- */
  app.post("/api/vless", async (req, reply) => {
    const body = vlessCreateSchema.parse(req.body);
    await mustPanel(body.panel);
    const { job, replayed } = await enqueue(
      req,
      actions.createVless({
        name: body.name,
        panel: body.panel,
        port: body.port,
        network: body.network,
        security: body.security,
        flow: body.flow,
        sni: body.sni,
        uuid: body.uuid,
      }),
      body.name,
    );
    reply.code(replayed ? 200 : 202);
    return { data: { job } };
  });

  app.delete("/api/vless/:name", async (req, reply) => {
    const { name } = nameParam.parse(req.params);
    if (!(await store.getInbound(name))) throw errors.notFound(`VLESS ${name}`);
    const { job, replayed } = await enqueue(req, actions.deleteVless(name), name);
    reply.code(replayed ? 200 : 202);
    return { data: { job } };
  });

  app.post("/api/vless/:name/link", async (req, reply) => {
    const { name } = nameParam.parse(req.params);
    if (!(await store.getInbound(name))) throw errors.notFound(`VLESS ${name}`);
    const { job } = await enqueue(req, actions.vlessLink(name), name);
    reply.code(202);
    return { data: { job } };
  });

  /* ---------- Outbounds ---------- */
  app.post("/api/outbounds", async (req, reply) => {
    const body = outboundCreateSchema.parse(req.body);
    await mustPanel(body.panel);
    if (!(await store.getTunnel(body.tunnel))) throw errors.notFound(`تونل ${body.tunnel}`);
    const { job, replayed } = await enqueue(
      req,
      actions.createOutbound({
        link: body.link,
        tunnel: body.tunnel,
        panel: body.panel,
        tag: body.tag,
        noApply: body.no_apply ?? false,
      }),
      body.tag,
    );
    reply.code(replayed ? 200 : 202);
    return { data: { job } };
  });

  app.delete("/api/outbounds/:name", async (req, reply) => {
    const { name } = nameParam.parse(req.params);
    if (!(await store.getOutbound(name))) throw errors.notFound(`outbound ${name}`);
    const { job, replayed } = await enqueue(req, actions.deleteOutbound(name), name);
    reply.code(replayed ? 200 : 202);
    return { data: { job } };
  });

  /* ---------- Routing ---------- */
  app.post("/api/routing/add", async (req, reply) => {
    const body = routeAddSchema.parse(req.body);
    await mustPanel(body.panel);
    const { job } = await enqueue(
      req,
      actions.addRoute({
        panel: body.panel,
        inboundTag: body.inbound_tag,
        outboundTag: body.outbound_tag,
        ruleTag: body.rule_tag,
      }),
      body.panel,
    );
    reply.code(202);
    return { data: { job } };
  });

  app.post("/api/routing/delete", async (req, reply) => {
    const body = routeDeleteSchema.parse(req.body);
    await mustPanel(body.panel);
    const { job } = await enqueue(req, actions.deleteRoute(body.panel, body.rule_tag), body.panel);
    reply.code(202);
    return { data: { job } };
  });

  app.post("/api/routing/destination", async (req, reply) => {
    const body = routeDestinationSchema.parse(req.body);
    await mustPanel(body.panel);
    const { job } = await enqueue(
      req,
      actions.setRouteDestination(body.panel, body.rule_tag, body.address, body.port),
      body.panel,
    );
    reply.code(202);
    return { data: { job } };
  });

  app.post("/api/routing/list", async (req, reply) => {
    const body = z.object({ panel: z.string().min(1) }).strict().parse(req.body);
    await mustPanel(body.panel);
    const { job } = await enqueue(req, actions.listRoutes(body.panel), body.panel);
    reply.code(202);
    return { data: { job } };
  });

  app.post("/api/routing/check", async (req, reply) => {
    const body = z.object({ panel: z.string().min(1) }).strict().parse(req.body);
    await mustPanel(body.panel);
    const { job } = await enqueue(req, actions.checkRoute(body.panel), body.panel);
    reply.code(202);
    return { data: { job } };
  });

  /* ---------- Mappings ---------- */
  app.post("/api/mappings", async (req, reply) => {
    const body = mappingCreateSchema.parse(req.body);
    await mustPanel(body.panel);
    if (!(await store.getTunnel(body.tunnel))) throw errors.notFound(`تونل ${body.tunnel}`);
    const { job, replayed } = await enqueue(
      req,
      actions.createMapping({
        name: body.name,
        tunnel: body.tunnel,
        panel: body.panel,
        inbound: body.inbound,
        outbound: body.outbound,
        remoteService: body.remote_service,
        description: body.description,
      }),
      body.name,
    );
    reply.code(replayed ? 200 : 202);
    return { data: { job } };
  });

  app.delete("/api/mappings/:name", async (req, reply) => {
    const { name } = nameParam.parse(req.params);
    if (!(await store.getMapping(name))) throw errors.notFound(`mapping ${name}`);
    const { job, replayed } = await enqueue(req, actions.deleteMapping(name), name);
    reply.code(replayed ? 200 : 202);
    return { data: { job } };
  });

  app.post("/api/mappings/:name/test", async (req, reply) => {
    const { name } = nameParam.parse(req.params);
    if (!(await store.getMapping(name))) throw errors.notFound(`mapping ${name}`);
    const { job } = await enqueue(req, actions.testMapping(name), name);
    reply.code(202);
    return { data: { job } };
  });

  app.post("/api/mappings/test-all", async (req, reply) => {
    const { job } = await enqueue(req, actions.testAllMappings());
    reply.code(202);
    return { data: { job } };
  });
}

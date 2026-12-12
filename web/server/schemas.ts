import { z } from "zod";

const name = z
  .string()
  .min(1)
  .max(32)
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/, "فقط حروف انگلیسی، رقم، - و _ مجاز است");

const ipv4 = z
  .string()
  .regex(
    /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/,
    "آدرس IPv4 نامعتبر است",
  );

const host = z
  .string()
  .min(1)
  .max(253)
  .regex(/^[A-Za-z0-9._-]+$/, "دامنه/IP نامعتبر است");

const cidr = z
  .string()
  .regex(/^\d{1,3}(\.\d{1,3}){3}\/\d{1,2}$/, "زیرشبکه باید به شکل CIDR باشد")
  .refine((v) => {
    const prefix = Number(v.split("/")[1]);
    return prefix >= 8 && prefix <= 30;
  }, "طول پیشوند باید بین ۸ و ۳۰ باشد");

const port = z.coerce.number().int().min(1).max(65535);
const mtu = z.coerce.number().int().min(576).max(9000);
const ttl = z.coerce.number().int().min(1).max(255);
const greKey = z.coerce.number().int().min(0).max(4294967295);

export const loginSchema = z
  .object({
    username: z.string().min(1).max(64).default("admin"),
    password: z.string().min(1).max(256),
  })
  .strict();

export const setupSchema = z
  .object({
    username: z.string().min(1).max(64).default("admin"),
    password: z.string().min(10).max(256),
  })
  .strict();

export const changePasswordSchema = z
  .object({
    current: z.string().min(1).max(256),
    password: z.string().min(10).max(256),
  })
  .strict();

export const tunnelCreateSchema = z
  .object({
    name,
    remote_ip: ipv4,
    local_ip: ipv4.optional(),
    subnet: cidr.optional(),
    mtu: mtu.optional(),
    ttl: ttl.optional(),
    key: greKey.optional(),
    no_start: z.boolean().optional(),
    no_firewall: z.boolean().optional(),
  })
  .strict();

export const tunnelUpdateSchema = z
  .object({
    remote_ip: ipv4.optional(),
    mtu: mtu.optional(),
    ttl: ttl.optional(),
    key: greKey.nullable().optional(),
  })
  .strict();

export const panelCreateSchema = z
  .object({
    name,
    host,
    port: port.optional(),
    base_path: z.string().max(120).regex(/^[A-Za-z0-9/_-]*$/, "مسیر پایه نامعتبر است").optional(),
    scheme: z.enum(["http", "https"]).optional(),
    username: z.string().max(64).optional(),
    password: z.string().max(200).optional(),
    api_token: z.string().max(400).optional(),
    insecure: z.boolean().optional(),
    role: z.enum(["iran", "foreign"]).optional(),
    public_ip: ipv4.optional(),
    gre_tunnel: name.optional(),
  })
  .strict()
  .refine((v) => Boolean(v.username && v.password) || Boolean(v.api_token), {
    message: "برای پنل باید نام کاربری/رمز یا API Token بدهید.",
    path: ["api_token"],
  });

export const panelUpdateSchema = z
  .object({
    host: host.optional(),
    port: port.optional(),
    base_path: z.string().max(120).regex(/^[A-Za-z0-9/_-]*$/).optional(),
    scheme: z.enum(["http", "https"]).optional(),
    username: z.string().max(64).optional(),
    password: z.string().max(200).optional(),
    api_token: z.string().max(400).optional(),
    insecure: z.boolean().optional(),
    role: z.enum(["iran", "foreign"]).optional(),
    public_ip: ipv4.optional(),
  })
  .strict();

export const inboundCreateSchema = z
  .object({
    name,
    panel: name,
    port: port.optional(),
    network: z.enum(["tcp", "udp"]).optional(),
    target_address: ipv4.optional(),
    target_port: port.optional(),
    tunnel: name.optional(),
    follow_redirect: z.boolean().optional(),
  })
  .strict();

export const inboundUpdateSchema = z
  .object({
    target_address: ipv4.optional(),
    target_port: port.optional(),
  })
  .strict();

export const vlessCreateSchema = z
  .object({
    name,
    panel: name,
    port: port.optional(),
    network: z.enum(["tcp", "ws", "grpc"]).optional(),
    security: z.enum(["none", "tls"]).optional(),
    flow: z.enum(["", "xtls-rprx-vision"]).optional(),
    sni: z.string().max(253).optional(),
    uuid: z.string().uuid().optional(),
  })
  .strict();

export const outboundCreateSchema = z
  .object({
    link: z.string().min(10).max(4000).refine((v) => /^vless:\/\//.test(v), "لینک باید vless:// باشد"),
    tunnel: name,
    panel: name,
    tag: z.string().max(48).regex(/^[A-Za-z0-9._-]+$/).optional(),
    no_apply: z.boolean().optional(),
  })
  .strict();

export const routeAddSchema = z
  .object({
    panel: name,
    inbound_tag: z.string().min(1).max(64),
    outbound_tag: z.string().min(1).max(64),
    rule_tag: z.string().min(1).max(64).optional(),
  })
  .strict();

export const routeDeleteSchema = z
  .object({
    panel: name,
    rule_tag: z.string().min(1).max(64),
  })
  .strict();

export const routeDestinationSchema = z
  .object({
    panel: name,
    rule_tag: z.string().min(1).max(64),
    address: ipv4,
    port: port.optional(),
  })
  .strict();

export const mappingCreateSchema = z
  .object({
    name,
    tunnel: name,
    panel: name,
    inbound: z.string().min(1).max(64),
    outbound: z.string().min(1).max(64),
    remote_service: port.optional(),
    description: z.string().max(200).optional(),
  })
  .strict();

export const settingsPatchSchema = z
  .object({
    range: cidr.optional(),
    mtu: mtu.optional(),
    ttl: ttl.optional(),
    ping_count: z.coerce.number().int().min(1).max(20).optional(),
    backup_keep: z.coerce.number().int().min(1).max(200).optional(),
    log_level: z.enum(["debug", "info", "warn", "error"]).optional(),
    install_source: z.string().max(200).regex(/^[A-Za-z0-9._:/-]*$/).optional(),
    forward_strategy: z.enum(["AsIs", "Change"]).optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, "هیچ تغییری ارسال نشده است.");

export const jobListQuery = z
  .object({
    limit: z.coerce.number().int().min(1).max(200).default(50),
  })
  .passthrough();

export const logsQuery = z.object({
  limit: z.coerce.number().int().min(1).max(2000).default(200),
  source: z.enum(["cli", "audit"]).default("cli"),
});

/* ---------- چندسروری ---------- */

export const serverCreateSchema = z
  .object({
    id: name.max(20),
    role: z.enum(["iran", "foreign"]),
    public_ip: ipv4,
    alias: z.string().max(60).optional(),
    notes: z.string().max(300).optional(),
    ssh_host: z.string().max(120).regex(/^[A-Za-z0-9._-]+$/).optional(),
    ssh_port: z.coerce.number().int().min(1).max(65535).optional(),
    ssh_user: z.string().max(32).regex(/^[A-Za-z0-9._-]+$/).optional(),
    ssh_key: z.string().max(200).regex(/^\/[A-Za-z0-9._/-]+$/).optional(),
  })
  .strict();

export const serverUpdateSchema = z
  .object({
    public_ip: ipv4.optional(),
    alias: z.string().max(60).optional(),
    notes: z.string().max(300).optional(),
    ssh_enabled: z.boolean().optional(),
    ssh_host: z.string().max(120).regex(/^[A-Za-z0-9._-]+$/).optional(),
    ssh_port: z.coerce.number().int().min(1).max(65535).optional(),
    ssh_user: z.string().max(32).regex(/^[A-Za-z0-9._-]+$/).optional(),
    ssh_key: z.string().max(200).regex(/^\/[A-Za-z0-9._/-]+$/).optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, "هیچ تغییری ارسال نشده است.");

export const mtunnelCreateSchema = z
  .object({
    name: name.max(20),
    iran: name.max(20),
    foreign: name.max(20),
    interface: name.max(15).optional(),
    foreign_interface: name.max(15).optional(),
    subnet: cidr.optional(),
    mtu: mtu.optional(),
    ttl: ttl.optional(),
    key: z.coerce.number().int().min(1).max(4294967295).optional(),
    start: z.boolean().default(true),
    firewall: z.boolean().default(true),
  })
  .strict();

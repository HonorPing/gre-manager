import { appendLine } from "./lib/fsx.ts";
import { paths } from "./config.ts";

export interface AuditEntry {
  ts: string;
  actor: string;
  ip: string;
  method: string;
  path: string;
  action?: string;
  target?: string;
  result: "ok" | "denied" | "error";
  status: number;
  request_id: string;
}

export async function audit(entry: Omit<AuditEntry, "ts">): Promise<void> {
  const line = JSON.stringify({ ts: new Date().toISOString(), ...entry });
  await appendLine(paths.webAudit, line, 0o600).catch(() => undefined);
}

export async function readAudit(limit: number): Promise<AuditEntry[]> {
  const { tailLog } = await import("./core/store.ts");
  const lines = await tailLog(limit, paths.webAudit);
  const out: AuditEntry[] = [];
  for (const line of lines) {
    try {
      out.push(JSON.parse(line) as AuditEntry);
    } catch {
      /* skip malformed lines */
    }
  }
  return out.reverse();
}

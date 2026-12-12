import { useCallback, useEffect, useState } from "react";
import { api } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { Card, Empty, ErrorBox, Spinner, Tabs } from "../components/ui";

interface AuditEntry {
  ts: string;
  actor: string;
  ip: string;
  method: string;
  path: string;
  action?: string;
  target?: string;
  result: string;
  status: number;
}

export function LogsPage() {
  const { t } = useI18n();
  const [source, setSource] = useState<"cli" | "audit">("cli");
  const [lines, setLines] = useState<string[]>([]);
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [auto, setAuto] = useState(true);

  const load = useCallback(async () => {
    try {
      if (source === "cli") {
        const res = await api.get<{ lines: string[] }>("/api/logs?source=cli&limit=400");
        setLines(res.lines);
      } else {
        const res = await api.get<{ entries: AuditEntry[] }>("/api/logs?source=audit&limit=200");
        setEntries(res.entries);
      }
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [source]);

  useEffect(() => {
    setLoading(true);
    void load();
  }, [load]);

  useEffect(() => {
    if (!auto) return;
    const id = setInterval(() => void load(), 5000);
    return () => clearInterval(id);
  }, [auto, load]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-lg font-semibold text-slate-100">{t("nav_logs")}</h1>
        <div className="flex flex-wrap items-center gap-2">
          <Tabs
            value={source}
            onChange={(v) => setSource(v)}
            items={[
              { value: "cli", label: t("logs_cli") },
              { value: "audit", label: t("logs_audit") },
            ]}
          />
          <label className="flex items-center gap-1.5 text-xs text-slate-400">
            <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} />
            live
          </label>
          <button type="button" className="btn-ghost !text-xs" onClick={() => void load()}>
            {t("refresh")}
          </button>
        </div>
      </div>

      {error ? <ErrorBox message={error} onRetry={() => void load()} /> : null}

      <Card>
        {loading ? (
          <div className="grid place-items-center py-12">
            <Spinner />
          </div>
        ) : source === "cli" ? (
          lines.length ? (
            <pre
              dir="ltr"
              className="mono max-h-[65vh] overflow-auto whitespace-pre-wrap rounded-xl bg-black/40 p-3 text-[11.5px] leading-relaxed text-slate-300"
            >
              {lines.join("\n")}
            </pre>
          ) : (
            <Empty />
          )
        ) : entries.length ? (
          <div className="table-wrap">
            <table className="tbl">
              <thead>
                <tr>
                  <th>time</th>
                  <th>actor</th>
                  <th>ip</th>
                  <th>action</th>
                  <th>target</th>
                  <th>status</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((e, i) => (
                  <tr key={`${e.ts}-${i}`}>
                    <td className="mono text-[11px] text-slate-400">{e.ts.replace("T", " ").slice(0, 19)}</td>
                    <td>{e.actor}</td>
                    <td className="mono text-[11px]">{e.ip}</td>
                    <td className="mono text-[11.5px]">
                      {e.action ?? e.path}
                      {e.method !== "GET" ? ` (${e.method})` : ""}
                    </td>
                    <td className="mono text-[11px]">{e.target ?? "—"}</td>
                    <td>
                      <span
                        className={`pill ${
                          e.result === "ok" ? "bg-emerald-500/15 text-emerald-300" : "bg-red-500/15 text-red-300"
                        }`}
                      >
                        {e.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty />
        )}
      </Card>
    </div>
  );
}

import { useState } from "react";
import { api } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useAsync, type JobController } from "../lib/hooks";
import { Card, Confirm, Empty, ErrorBox, Spinner } from "../components/ui";

interface Backup {
  name: string;
  size: number;
  created_at: string;
  kind: "archive" | "dir";
}

function human(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

export function BackupsPage({ jobs }: { jobs: JobController }) {
  const { t } = useI18n();
  const list = useAsync(() => api.get<{ items: Backup[]; dir: string }>("/api/backups"), []);
  const [restoring, setRestoring] = useState<Backup | null>(null);
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-lg font-semibold text-slate-100">{t("nav_backups")}</h1>
        <div className="flex gap-2">
          <button type="button" className="btn-ghost !text-xs" onClick={list.reload}>
            {t("refresh")}
          </button>
          <button
            type="button"
            className="btn-primary !text-xs"
            onClick={() => jobs.start(t("backup_now"), api.post("/api/backups"), list.reload)}
          >
            {t("backup_now")}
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
        ) : !list.data?.items.length ? (
          <Empty />
        ) : (
          <div className="table-wrap">
            <table className="tbl">
              <thead>
                <tr>
                  <th>{t("name")}</th>
                  <th>{t("size")}</th>
                  <th>{t("created")}</th>
                  <th>{t("actions")}</th>
                </tr>
              </thead>
              <tbody>
                {list.data.items.map((b) => (
                  <tr key={b.name}>
                    <td className="mono text-[12px]">{b.name}</td>
                    <td className="mono">{human(b.size)}</td>
                    <td className="mono text-[11.5px] text-slate-400">{b.created_at.replace("T", " ").slice(0, 19)}</td>
                    <td>
                      <div className="flex flex-wrap gap-1.5">
                        {b.kind === "archive" ? (
                          <a className="btn-ghost !px-2 !py-1 !text-[11px]" href={`/api/backups/${encodeURIComponent(b.name)}/download`}>
                            {t("download")}
                          </a>
                        ) : null}
                        <button type="button" className="btn-danger !px-2 !py-1 !text-[11px]" onClick={() => setRestoring(b)}>
                          {t("restore")}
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
      <p className="mono text-[11px] text-slate-500">{list.data?.dir}</p>

      <Confirm
        open={!!restoring}
        title={`${t("restore")} — ${restoring?.name ?? ""}`}
        message="بازگردانی، تنظیمات فعلی را جایگزین می‌کند و سرویس‌ها ری‌استارت می‌شوند. ادامه می‌دهید؟"
        onCancel={() => setRestoring(null)}
        onConfirm={async () => {
          if (!restoring) return;
          try {
            await jobs.start(t("restore"), api.post("/api/backups/restore", { name: restoring.name }), list.reload);
            setRestoring(null);
          } catch (e) {
            setError((e as Error).message);
          }
        }}
      />
    </div>
  );
}

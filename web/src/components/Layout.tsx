import { useEffect, useRef, useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { useI18n } from "../lib/i18n";
import { useAsync, useInterval, type JobController } from "../lib/hooks";
import { Icon, type IconName } from "./icons";
import { JobDrawer } from "./JobDrawer";
import { api } from "../lib/api";

type NavItem = { to: string; key: Parameters<ReturnType<typeof useI18n>["t"]>[0]; icon: IconName };

const GROUPS: Array<{ title: "nav_group_ops" | "nav_group_xray" | "nav_group_system"; items: NavItem[] }> = [
  {
    title: "nav_group_ops",
    items: [
      { to: "/", key: "nav_dashboard", icon: "dashboard" },
      { to: "/tunnels", key: "nav_tunnels", icon: "tunnel" },
      { to: "/servers", key: "nav_servers", icon: "server" },
      { to: "/topology", key: "nav_topology", icon: "topology" },
    ],
  },
  {
    title: "nav_group_xray",
    items: [
      { to: "/panels", key: "nav_panels", icon: "panel" },
      { to: "/inbounds", key: "nav_inbounds", icon: "inbound" },
      { to: "/vless", key: "nav_vless", icon: "vless" },
      { to: "/outbounds", key: "nav_outbounds", icon: "outbound" },
      { to: "/routing", key: "nav_routing", icon: "routing" },
      { to: "/mappings", key: "nav_mappings", icon: "mapping" },
    ],
  },
  {
    title: "nav_group_system",
    items: [
      { to: "/diagnostics", key: "nav_diagnostics", icon: "diagnostics" },
      { to: "/backups", key: "nav_backups", icon: "backup" },
      { to: "/logs", key: "nav_logs", icon: "logs" },
      { to: "/settings", key: "nav_settings", icon: "settings" },
    ],
  },
];

interface WebStatus {
  version: string;
  listen: string;
  loopback_only: boolean;
}

export function Layout({ username, onLogout, jobs }: { username: string; onLogout: () => void; jobs: JobController }) {
  const { t, lang, setLang, dir } = useI18n();
  const [open, setOpen] = useState(false);
  const location = useLocation();
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const status = useAsync(() => api.get<WebStatus>("/api/web/status"), []);
  useInterval(status.reload, 30_000);

  useEffect(() => setOpen(false), [location.pathname]);

  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
  }, [open]);

  const current = GROUPS.flatMap((g) => g.items).find((it) =>
    it.to === "/" ? location.pathname === "/" : location.pathname.startsWith(it.to),
  );

  const nav = (
    <div className="flex h-full flex-col gap-6">
      <nav className="flex flex-col gap-5" aria-label={t("nav_main")}>
        {GROUPS.map((group) => (
          <div key={group.title}>
            <p className="eyebrow mb-2 px-2.5">{t(group.title)}</p>
            <ul className="space-y-0.5">
              {group.items.map((item) => (
                <li key={item.to}>
                  <NavLink
                    to={item.to}
                    end={item.to === "/"}
                    className={({ isActive }) =>
                      `group relative flex min-h-[38px] items-center gap-2.5 rounded-control px-2.5 text-sm transition-colors ${
                        isActive
                          ? "bg-brand-500/[0.1] font-medium text-brand-300"
                          : "text-slate-400 hover:bg-white/[0.05] hover:text-slate-100"
                      }`
                    }
                  >
                    {({ isActive }) => (
                      <>
                        <span
                          aria-hidden
                          className={`absolute inset-y-1.5 start-0 w-[2px] rounded-full transition-opacity ${
                            isActive ? "bg-brand-400 opacity-100" : "opacity-0"
                          }`}
                        />
                        <Icon name={item.icon} size={17} className="shrink-0 opacity-90" />
                        <span className="truncate">{t(item.key)}</span>
                      </>
                    )}
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
      <div className="mt-auto rounded-control border border-white/[0.07] bg-ink-900/60 p-2.5">
        <div className="flex items-center gap-2 text-2xs text-slate-400">
          <span
            aria-hidden
            className={`dot ${status.error ? "text-[#F2777A]" : status.data ? "text-brand-400" : "text-slate-600"}`}
          />
          <span>
            {status.error ? t("core_unreachable") : status.data ? t("core_ok") : t("loading")}
          </span>
        </div>
        <div className="mono mt-1 truncate text-2xs text-slate-600" dir="ltr">
          {status.data ? `v${status.data.version} · ${status.data.listen}` : "—"}
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen" dir={dir}>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:start-4 focus:top-4 focus:z-50 focus:rounded-control focus:bg-brand-500 focus:px-3 focus:py-2 focus:text-sm focus:font-semibold focus:text-[#052A1F]"
      >
        {t("skip_to_content")}
      </a>

      <header className="sticky top-0 z-30 border-b border-white/[0.07] bg-ink-900/85 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-[1240px] items-center gap-3 px-3 sm:px-5">
          <button
            type="button"
            className="btn-icon lg:hidden"
            onClick={() => setOpen(true)}
            aria-label={t("open_menu")}
            aria-expanded={open}
            aria-controls="app-nav"
          >
            <Icon name="menu" />
          </button>

          <div className="flex min-w-0 items-center gap-2.5">
            <span
              aria-hidden
              className="grid h-8 w-8 shrink-0 place-items-center rounded-control border border-brand-500/25 bg-brand-500/10 text-brand-400"
            >
              <Icon name="tunnel" size={17} />
            </span>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold leading-tight text-slate-100">{t("app_name")}</p>
              <p className="truncate text-2xs leading-tight text-slate-500">{t(current?.key ?? "nav_dashboard")}</p>
            </div>
          </div>

          <div className="ms-auto flex items-center gap-1.5">
            <button
              type="button"
              className="btn-icon"
              onClick={() => setLang(lang === "fa" ? "en" : "fa")}
              title={t("language")}
              aria-label={t("language")}
            >
              <Icon name="globe" size={17} />
            </button>
            <span className="hidden items-center gap-1.5 rounded-full border border-white/[0.07] px-2.5 py-1 text-2xs text-slate-400 sm:inline-flex">
              <Icon name="user" size={13} />
              <span className="max-w-[12ch] truncate" dir="ltr">
                {username}
              </span>
            </span>
            <button type="button" className="btn-ghost !min-h-[34px] !px-2.5 !text-xs" onClick={onLogout}>
              <Icon name="logout" size={15} />
              <span className="hidden sm:inline">{t("sign_out")}</span>
            </button>
          </div>
        </div>
      </header>

      <div className="mx-auto flex w-full max-w-[1240px] gap-6 px-3 py-4 sm:px-5 lg:py-7">
        <aside id="app-nav" className="sticky top-[4.6rem] hidden h-[calc(100vh-6.4rem)] w-56 shrink-0 lg:block">
          {nav}
        </aside>

        {open ? (
          <div className="fixed inset-0 z-40 lg:hidden">
            <button
              type="button"
              className="absolute inset-0 bg-black/60 backdrop-blur-sm"
              aria-label={t("close")}
              onClick={() => setOpen(false)}
            />
            <div
              role="dialog"
              aria-modal="true"
              aria-label={t("nav_main")}
              className="absolute inset-y-0 start-0 flex w-[84%] max-w-[300px] flex-col overflow-y-auto border-e border-white/[0.07] bg-ink-850 p-3 shadow-lift"
            >
              <div className="mb-4 flex items-center justify-between">
                <span className="text-sm font-semibold text-slate-100">{t("app_name")}</span>
                <button ref={closeRef} type="button" className="btn-icon" onClick={() => setOpen(false)} aria-label={t("close")}>
                  <Icon name="close" size={16} />
                </button>
              </div>
              {nav}
            </div>
          </div>
        ) : null}

        <main id="main" className="min-w-0 flex-1">
          <div key={location.pathname} className="animate-rise">
            <Outlet />
          </div>
          <JobDrawer jobs={jobs} />
        </main>
      </div>
    </div>
  );
}

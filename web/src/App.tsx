import { useCallback, useEffect, useState } from "react";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { api, ApiFailure, setCsrf } from "./lib/api";
import { I18nProvider, useI18n } from "./lib/i18n";
import { useJobRunner } from "./lib/hooks";
import { Layout } from "./components/Layout";
import { JobDrawer } from "./components/JobDrawer";
import { LoginPage, SetupPage } from "./pages/Login";
import { DashboardPage } from "./pages/Dashboard";
import { TunnelsPage } from "./pages/Tunnels";
import { ServersPage } from "./pages/Servers";
import { TopologyPage } from "./pages/Topology";
import { PanelsPage } from "./pages/Panels";
import { InboundsPage } from "./pages/Inbounds";
import { VlessPage } from "./pages/Vless";
import { OutboundsPage } from "./pages/Outbounds";
import { RoutingPage } from "./pages/Routing";
import { MappingsPage } from "./pages/Mappings";
import { DiagnosticsPage } from "./pages/Diagnostics";
import { BackupsPage } from "./pages/Backups";
import { LogsPage } from "./pages/Logs";
import { SettingsPage } from "./pages/Settings";

type SessionState =
  | { kind: "loading" }
  | { kind: "setup" }
  | { kind: "anon" }
  | { kind: "in"; username: string; expiresAt: string };

function Shell() {
  const { t } = useI18n();
  const [session, setSession] = useState<SessionState>({ kind: "loading" });
  const jobs = useJobRunner();

  const load = useCallback(async () => {
    try {
      const res = await api.get<{
        authenticated: boolean;
        username?: string;
        csrf_token?: string;
        setup_required?: boolean;
        expires_at?: string;
      }>("/api/auth/session");
      if (res.authenticated && res.setup_required === undefined) {
        if (res.csrf_token) setCsrf(res.csrf_token);
        setSession({ kind: "in", username: res.username ?? "admin", expiresAt: res.expires_at ?? "" });
      } else if (res.setup_required) {
        setSession({ kind: "setup" });
      } else {
        setSession({ kind: "anon" });
      }
    } catch (e) {
      setSession(e instanceof ApiFailure && e.status === 401 ? { kind: "anon" } : { kind: "anon" });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const onUnauthorized = () => setSession({ kind: "anon" });
    window.addEventListener("gm:unauthorized", onUnauthorized);
    return () => window.removeEventListener("gm:unauthorized", onUnauthorized);
  }, []);

  if (session.kind === "loading") {
    return <div className="grid min-h-screen place-items-center text-sm text-slate-400">{t("loading")}</div>;
  }
  if (session.kind === "setup") {
    return <SetupPage onDone={() => void load()} />;
  }
  if (session.kind === "anon") {
    return <LoginPage onDone={() => void load()} />;
  }

  const logout = async () => {
    try {
      await api.post("/api/auth/logout");
    } finally {
      setCsrf("");
      setSession({ kind: "anon" });
    }
  };

  return (
    <>
      <Routes>
        <Route element={<Layout username={session.username} onLogout={logout} jobs={jobs} />}>
          <Route path="/" element={<DashboardPage jobs={jobs} />} />
          <Route path="/tunnels" element={<TunnelsPage jobs={jobs} />} />
          <Route path="/servers" element={<ServersPage jobs={jobs} />} />
          <Route path="/topology" element={<TopologyPage />} />
          <Route path="/panels" element={<PanelsPage jobs={jobs} />} />
          <Route path="/inbounds" element={<InboundsPage jobs={jobs} />} />
          <Route path="/vless" element={<VlessPage jobs={jobs} />} />
          <Route path="/outbounds" element={<OutboundsPage jobs={jobs} />} />
          <Route path="/routing" element={<RoutingPage jobs={jobs} />} />
          <Route path="/mappings" element={<MappingsPage jobs={jobs} />} />
          <Route path="/diagnostics" element={<DiagnosticsPage jobs={jobs} />} />
          <Route path="/backups" element={<BackupsPage jobs={jobs} />} />
          <Route path="/logs" element={<LogsPage />} />
          <Route path="/settings" element={<SettingsPage jobs={jobs} />} />
          <Route path="*" element={<DashboardPage jobs={jobs} />} />
        </Route>
      </Routes>
      <JobDrawer jobs={jobs} />
    </>
  );
}

export default function App() {
  return (
    <I18nProvider>
      <BrowserRouter>
        <Shell />
      </BrowserRouter>
    </I18nProvider>
  );
}

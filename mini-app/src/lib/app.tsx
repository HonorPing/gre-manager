import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, type Catalog, type Me, type Service, type Ticket, type WalletInfo } from "./api";

type AppData = {
  me: Me | null;
  catalog: Catalog | null;
  services: Service[];
  wallet: WalletInfo | null;
  tickets: Ticket[];
  settings: { brand_name: string; support_username: string; announcements: string[] } | null;
  loading: boolean;
  error: string | null;
  reload: () => Promise<void>;
  reloadWallet: () => Promise<void>;
  reloadServices: () => Promise<void>;
  reloadTickets: () => Promise<void>;
};

const AppContext = createContext<AppData | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [services, setServices] = useState<Service[]>([]);
  const [wallet, setWallet] = useState<WalletInfo | null>(null);
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [settings, setSettings] = useState<AppData["settings"]>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reloadWallet = useCallback(async () => {
    setWallet(await api<WalletInfo>("/api/wallet"));
  }, []);

  const reloadServices = useCallback(async () => {
    const data = await api<{ services: Service[] }>("/api/services");
    setServices(data.services);
  }, []);

  const reloadTickets = useCallback(async () => {
    const data = await api<{ tickets: Ticket[] }>("/api/tickets");
    setTickets(data.tickets);
  }, []);

  const reload = useCallback(async () => {
    setError(null);
    try {
      const [meData, catalogData, walletData, servicesData, settingsData] = await Promise.all([
        api<Me>("/api/me"),
        api<Catalog>("/api/catalog"),
        api<WalletInfo>("/api/wallet"),
        api<{ services: Service[] }>("/api/services"),
        api<AppData["settings"]>("/api/settings"),
      ]);
      setMe(meData);
      setCatalog(catalogData);
      setWallet(walletData);
      setServices(servicesData.services);
      setSettings(settingsData);
    } catch (err) {
      setError(err instanceof Error ? err.message : "خطا در دریافت داده");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const value = useMemo(
    () => ({
      me,
      catalog,
      services,
      wallet,
      tickets,
      settings,
      loading,
      error,
      reload,
      reloadWallet,
      reloadServices,
      reloadTickets,
    }),
    [me, catalog, services, wallet, tickets, settings, loading, error, reload, reloadWallet, reloadServices, reloadTickets],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppData {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp outside AppProvider");
  return ctx;
}

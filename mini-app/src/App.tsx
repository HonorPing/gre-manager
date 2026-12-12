import { Suspense, type ReactNode } from "react";
import { RouterProvider, useRouter } from "./lib/router";
import { AppProvider, useApp } from "./lib/app";
import { ToastProvider, Button, SignalLoader } from "./components/ui";
import { BottomNav } from "./components/Nav";
import HomePage from "./pages/Home";
import ShopPage from "./pages/Shop";
import ServicesPage from "./pages/Services";
import ServiceDetailPage from "./pages/ServiceDetail";
import WalletPage from "./pages/Wallet";
import TransactionsPage from "./pages/Transactions";
import SupportPage from "./pages/Support";
import ProfilePage from "./pages/Profile";
import SettingsPage from "./pages/Settings";

function Shell() {
  const { path } = useRouter();
  const { loading, error, reload } = useApp();

  if (loading) {
    return (
      <div className="flex min-h-[100dvh] flex-col items-center justify-center gap-4">
        <SignalLoader />
        <p className="text-xs text-ink-500">در حال آماده‌سازی</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex min-h-[100dvh] flex-col items-center justify-center gap-4 px-8 text-center">
        <p className="text-sm text-ink-100">{error}</p>
        <p className="text-xs leading-6 text-ink-500">اتصال را بررسی کنید و دوباره تلاش کنید.</p>
        <Button onClick={() => void reload()}>تلاش دوباره</Button>
      </div>
    );
  }

  return (
    <>
      <main className="mx-auto w-full max-w-md flex-1 px-4 pb-[calc(var(--nav-h)+var(--safe-b)+20px)] pt-[calc(env(safe-area-inset-top,0px)+12px)]">
        <Suspense fallback={<div className="py-16"><SignalLoader /></div>}>
          <div key={path} className="page">
            <Page path={path} />
          </div>
        </Suspense>
      </main>
      <BottomNav />
    </>
  );
}

function Page({ path }: { path: string }): ReactNode {
  if (path === "/") return <HomePage />;
  if (path === "/shop") return <ShopPage />;
  if (path === "/services") return <ServicesPage />;
  if (path.startsWith("/services/")) return <ServiceDetailPage id={path.slice("/services/".length)} />;
  if (path === "/wallet") return <WalletPage />;
  if (path === "/transactions") return <TransactionsPage />;
  if (path === "/support") return <SupportPage />;
  if (path === "/settings") return <SettingsPage />;
  if (path === "/profile") return <ProfilePage />;
  return (
    <div className="py-16 text-center">
      <p className="text-sm text-ink-300">صفحه پیدا نشد</p>
    </div>
  );
}

export default function App() {
  return (
    <RouterProvider>
      <ToastProvider>
        <AppProvider>
          <Shell />
        </AppProvider>
      </ToastProvider>
    </RouterProvider>
  );
}

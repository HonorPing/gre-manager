export type TelegramWebApp = {
  initData: string;
  initDataUnsafe?: { user?: { id: number; first_name: string; last_name?: string; username?: string } };
  ready: () => void;
  expand: () => void;
  close: () => void;
  colorScheme?: "light" | "dark";
  themeParams?: Record<string, string>;
  viewportHeight?: number;
  isExpanded?: boolean;
  setHeaderColor?: (color: string) => void;
  setBackgroundColor?: (color: string) => void;
  openLink?: (url: string) => void;
  openTelegramLink?: (url: string) => void;
  HapticFeedback?: {
    impactOccurred: (style: string) => void;
    notificationOccurred: (type: string) => void;
    selectionChanged: () => void;
  };
};

declare global {
  interface Window {
    Telegram?: { WebApp?: TelegramWebApp };
  }
}

export function telegram(): TelegramWebApp | undefined {
  return window.Telegram?.WebApp;
}

/** Called once on boot: expand to full height, match the panel chrome to the theme. */
export function initTelegram(): void {
  const app = telegram();
  if (!app) return;
  try {
    app.ready();
    app.expand();
    app.setHeaderColor?.("#06080C");
    app.setBackgroundColor?.("#06080C");
  } catch {
    /* older clients only implement part of the surface */
  }
  document.documentElement.style.setProperty("--tg-viewport-height", `${app.viewportHeight ?? window.innerHeight}px`);
}

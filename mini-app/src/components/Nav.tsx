import { useEffect, useRef, useState } from "react";
import { useRouter } from "../lib/router";

type Item = { path: string; label: string; icon: JSX.Element };

const icon = (d: string) => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
    <path d={d} strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const ITEMS: Item[] = [
  { path: "/", label: "خانه", icon: icon("M4 11.5 12 5l8 6.5V19a1 1 0 0 1-1 1h-5v-6h-4v6H5a1 1 0 0 1-1-1z") },
  { path: "/shop", label: "فروشگاه", icon: icon("M5 8h14l-1.2 11H6.2zM9 8V6a3 3 0 0 1 6 0v2") },
  { path: "/services", label: "سرویس‌ها", icon: icon("M4 7h16M4 12h16M4 17h10") },
  { path: "/wallet", label: "کیف پول", icon: icon("M4 8.5A2.5 2.5 0 0 1 6.5 6H18a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6.5A2.5 2.5 0 0 1 4 16.5zM16 12h2") },
  { path: "/profile", label: "پروفایل", icon: icon("M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM5 20c1.4-3.2 4-4.8 7-4.8s5.6 1.6 7 4.8") },
];

export function BottomNav() {
  const { path, navigate } = useRouter();
  const containerRef = useRef<HTMLElement>(null);
  const [indicator, setIndicator] = useState<{ left: number; width: number; ready: boolean }>({ left: 0, width: 0, ready: false });

  const activeIndex = ITEMS.findIndex((item) => (item.path === "/" ? path === "/" : path.startsWith(item.path)));

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const index = activeIndex >= 0 ? activeIndex : 0;
    const target = container.querySelectorAll<HTMLButtonElement>("button[data-nav]")[index];
    if (!target) return;
    const move = () => setIndicator({ left: target.offsetLeft, width: target.offsetWidth, ready: true });
    move();
    const observer = new ResizeObserver(move);
    observer.observe(container);
    return () => observer.disconnect();
  }, [activeIndex]);

  return (
    <nav
      ref={containerRef}
      aria-label="ناوبری اصلی"
      className="fixed inset-x-0 bottom-0 z-30 mx-auto max-w-md border-t border-white/[0.07] bg-void-950/85 pb-[var(--safe-b)] backdrop-blur-md"
    >
      <div className="relative flex h-[var(--nav-h)] items-stretch px-2">
        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-1.5 h-0.5 rounded-full bg-accent-400 transition-[transform,opacity] duration-300 ease-[cubic-bezier(0.16,1,0.3,1)]"
          style={{
            width: indicator.width ? Math.max(18, indicator.width * 0.34) : 0,
            opacity: indicator.ready ? 1 : 0,
            transform: `translateX(${indicator.left + (indicator.width ? indicator.width * 0.33 : 0)}px)`,
          }}
        />
        {ITEMS.map((item) => {
          const active = item.path === "/" ? path === "/" : path.startsWith(item.path);
          return (
            <button
              key={item.path}
              data-nav
              type="button"
              aria-current={active ? "page" : undefined}
              onClick={() => navigate(item.path)}
              className={`press flex flex-1 flex-col items-center justify-center gap-1 rounded-2xl pt-2 text-[10.5px] transition-colors ${
                active ? "text-accent-300" : "text-ink-500 hover:text-ink-300"
              }`}
            >
              <span className={`transition-transform duration-300 ${active ? "-translate-y-0.5" : ""}`}>{item.icon}</span>
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}

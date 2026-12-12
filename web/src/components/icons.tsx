import type { SVGProps } from "react";

/**
 * The panel's icon set: one stroke weight, one 24px grid, drawn inline so the
 * page never waits on an icon font or CDN.
 */
export type IconName =
  | "dashboard"
  | "tunnel"
  | "panel"
  | "inbound"
  | "vless"
  | "outbound"
  | "routing"
  | "mapping"
  | "diagnostics"
  | "backup"
  | "logs"
  | "settings"
  | "menu"
  | "close"
  | "chevron"
  | "check"
  | "alert"
  | "refresh"
  | "plus"
  | "trash"
  | "edit"
  | "copy"
  | "stop"
  | "expand"
  | "logout"
  | "globe"
  | "user"
  | "terminal"
  | "server"
  | "upload"
  | "link"
  | "topology";

const PATHS: Record<IconName, string> = {
  dashboard: "M4 13h6V4H4v9Zm0 7h6v-5H4v5ZM14 20h6v-9h-6v9Zm0-16v5h6V4h-6Z",
  tunnel: "M4 8h13m0 0-3-3m3 3-3 3M20 16H7m0 0 3-3m-3 3 3 3",
  panel: "M4 5h16v5H4zM4 14h16v5H4zM7 7.5h.01M7 16.5h.01",
  inbound: "M12 4v10m0 0 3.5-3.5M12 14l-3.5-3.5M4 17v2a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-2",
  vless: "M12 3 5 6.5v5c0 4.2 2.9 7.7 7 9.5 4.1-1.8 7-5.3 7-9.5v-5L12 3Zm-2.5 9 2 2 3.5-4",
  outbound: "M12 20V10m0 0 3.5 3.5M12 10l-3.5 3.5M4 7V5a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v2",
  routing: "M5 6h6m0 0a4 4 0 0 1 4 4v0a4 4 0 0 0 4 4h0M5 18h6m4-12h4",
  mapping: "M4 8h4l3 8h4l3-8h2M4 16h4",
  diagnostics: "M3 12h3l2.5-6 3.5 12 2.5-6H21",
  backup: "M4 8v11a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1V8M4 8l2-4h12l2 4M4 8h16M10 12h4",
  logs: "M5 5h14M5 10h14M5 15h9M5 20h6",
  settings: "M4 7h9m3 0h4M4 17h4m3 0h9M15 4v6M9 14v6",
  menu: "M4 7h16M4 12h16M4 17h16",
  close: "M6 6l12 12M18 6 6 18",
  chevron: "M9 6l6 6-6 6",
  check: "M5 12.5 9.5 17 19 7",
  alert: "M12 4 3 20h18L12 4Zm0 5v6m0 3v.01",
  refresh: "M20 11a8 8 0 1 0-2.6 6M20 5v6h-6",
  plus: "M12 5v14M5 12h14",
  trash: "M4 7h16M9 7V5h6v2m-8 0 1 13h8l1-13",
  edit: "M4 20h4l10-10-4-4L4 16v4Zm10-14 4 4",
  copy: "M9 9h10v10H9zM5 15V5h10",
  stop: "M7 7h10v10H7z",
  expand: "M5 9V5h4M19 15v4h-4M5 5l5 5M19 19l-5-5",
  logout: "M15 5H6a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h9M14 12h7m0 0-3-3m3 3-3 3",
  globe: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 0c-3 3-3 15 0 18m0-18c3 3 3 15 0 18M3.5 9h17M3.5 15h17",
  user: "M8 8a4 4 0 1 0 8 0 4 4 0 0 0-8 0Zm-3 12c1.5-3.5 4-5 7-5s5.5 1.5 7 5",
  terminal: "M4 5h16v14H4zM8 10l2 2-2 2m4 0h4",
  server: "M4 5h16v6H4zM4 13h16v6H4zM7 8h.01M7 16h.01",
  upload: "M12 16V4m0 0L8 8m4-4 4 4M4 20h16",
  link: "M10 13a5 5 0 0 0 7.1 0l2-2a5 5 0 0 0-7.1-7.1L11 5M14 11a5 5 0 0 0-7.1 0l-2 2a5 5 0 0 0 7.1 7.1L13 19",
  topology: "M5 12h4m6 0h4M9 12a3 3 0 1 0 6 0 3 3 0 0 0-6 0Z",
};

export function Icon({
  name,
  size = 18,
  className = "",
  ...rest
}: { name: IconName; size?: number; className?: string } & Omit<SVGProps<SVGSVGElement>, "name">) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={className}
      {...rest}
    >
      <path d={PATHS[name]} />
    </svg>
  );
}

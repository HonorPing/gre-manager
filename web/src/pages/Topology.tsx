import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useAsync } from "../lib/hooks";
import { Empty, ErrorBox, SkeletonBlock } from "../components/ui";
import { Icon } from "../components/icons";

interface TopoServer {
  id: string;
  name: string;
  role: "iran" | "foreign";
  public_ip: string;
  status: string;
  os?: string | null;
}

interface TopoEdge {
  tunnel: string;
  iran: string | null;
  foreign: string | null;
  subnet: string | null;
  status: string;
  service: string | null;
  managed_locally: boolean;
}

interface Topology {
  servers: TopoServer[];
  tunnels: TopoEdge[];
  orphans: number;
}

const W = 880;
const NODE_W = 190;
const NODE_H = 64;
const PAD_Y = 56;
const MIN_SCALE = 0.5;
const MAX_SCALE = 2.2;

export function TopologyPage() {
  const { t, dir } = useI18n();
  const topo = useAsync(() => api.get<Topology>("/api/topology"), []);
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [selected, setSelected] = useState<string | null>(null);
  const drag = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);
  const wrap = useRef<HTMLDivElement | null>(null);

  const iran = useMemo(() => (topo.data?.servers ?? []).filter((s) => s.role === "iran"), [topo.data]);
  const foreign = useMemo(() => (topo.data?.servers ?? []).filter((s) => s.role === "foreign"), [topo.data]);
  const edges = topo.data?.tunnels ?? [];

  const rows = Math.max(iran.length, foreign.length, 1);
  const H = Math.max(260, PAD_Y * 2 + rows * (NODE_H + 26));

  const pos = (i: number, n: number) => PAD_Y + ((H - PAD_Y * 2) / Math.max(n, 1)) * (i + 0.5);
  const iranPos = useMemo(() => {
    const m = new Map<string, { x: number; y: number }>();
    iran.forEach((s, i) => m.set(s.id, { x: 40, y: pos(i, iran.length) }));
    return m;
  }, [iran, H]);
  const foreignPos = useMemo(() => {
    const m = new Map<string, { x: number; y: number }>();
    foreign.forEach((s, i) => m.set(s.id, { x: W - NODE_W - 40, y: pos(i, foreign.length) }));
    return m;
  }, [foreign, H]);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey && Math.abs(e.deltaY) < 12) return;
      e.preventDefault();
      setScale((s) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, s - e.deltaY * 0.0012)));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
  const zoom = (d: number) => setScale((s) => clamp(s + d, MIN_SCALE, MAX_SCALE));
  const reset = () => {
    setScale(1);
    setOffset({ x: 0, y: 0 });
  };

  const edgePath = (a: { x: number; y: number }, b: { x: number; y: number }) => {
    const ax = a.x + NODE_W;
    const bx = b.x;
    const mid = (ax + bx) / 2;
    return `M${ax},${a.y + NODE_H / 2} C${mid},${a.y + NODE_H / 2} ${mid},${b.y + NODE_H / 2} ${bx},${b.y + NODE_H / 2}`;
  };

  const labelOffset = useMemo(() => {
    const groups = new Map<string, number>();
    const out = new Map<string, number>();
    edges.forEach((e) => {
      const key = `${e.iran}|${e.foreign}`;
      const i = groups.get(key) ?? 0;
      groups.set(key, i + 1);
      out.set(e.tunnel, i);
    });
    return out;
  }, [edges]);
  const groupSize = useMemo(() => {
    const groups = new Map<string, number>();
    edges.forEach((e) => {
      const key = `${e.iran}|${e.foreign}`;
      groups.set(key, (groups.get(key) ?? 0) + 1);
    });
    return groups;
  }, [edges]);

  const selectedEdge = edges.find((e) => e.tunnel === selected) ?? null;
  const stateTone = (e: TopoEdge) =>
    e.service === "up" || e.status === "active" ? "good" : e.service === "missing" ? "bad" : "warn";

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="eyebrow">{t("nav_group_ops")}</p>
          <h1 className="mt-1 text-xl font-semibold text-slate-100">{t("nav_topology")}</h1>
          <p className="mt-1 text-sm text-slate-400">
            <span className="tabular-nums">{(topo.data?.servers ?? []).length}</span> {t("servers_count")} ·{" "}
            <span className="tabular-nums">{edges.length}</span> {t("topology_edges")}
            {topo.data?.orphans ? ` · ${topo.data.orphans} ${t("topology_orphans")}` : ""}
          </p>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            className="btn-icon"
            onClick={() => zoom(-0.2)}
            aria-label={t("topology_zoom_out")}
            title={t("topology_zoom_out")}
          >
            <span aria-hidden className="text-base leading-none">
              −
            </span>
          </button>
          <span className="num w-12 text-center text-xs text-slate-400" dir="ltr">
            {Math.round(scale * 100)}%
          </span>
          <button
            type="button"
            className="btn-icon"
            onClick={() => zoom(0.2)}
            aria-label={t("topology_zoom_in")}
            title={t("topology_zoom_in")}
          >
            <span aria-hidden className="text-base leading-none">
              +
            </span>
          </button>
          <button type="button" className="btn-ghost !h-9" onClick={reset}>
            {t("topology_reset")}
          </button>
        </div>
      </header>

      {topo.loading ? (
        <div className="card p-4">
          <SkeletonBlock rows={8} />
        </div>
      ) : topo.error ? (
        <div className="card p-4">
          <ErrorBox message={topo.error} onRetry={topo.reload} />
        </div>
      ) : !iran.length && !foreign.length && !edges.length ? (
        <div className="card">
          <Empty icon="topology" text={t("topology_empty")} />
        </div>
      ) : (
        <div className="grid gap-3 lg:grid-cols-[1fr_18rem]">
          <section className="card overflow-hidden">
            <div
              ref={wrap}
              className="relative touch-none select-none overflow-hidden"
              onPointerDown={(e) => {
                if ((e.target as SVGElement).closest("[data-node]")) return;
                drag.current = { x: e.clientX, y: e.clientY, ox: offset.x, oy: offset.y };
                (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
              }}
              onPointerMove={(e) => {
                if (!drag.current) return;
                setOffset({
                  x: drag.current.ox + (e.clientX - drag.current.x),
                  y: drag.current.oy + (e.clientY - drag.current.y),
                });
              }}
              onPointerUp={() => {
                drag.current = null;
              }}
              onPointerCancel={() => {
                drag.current = null;
              }}
              role="application"
              aria-label={t("topology_hint")}
            >
              <svg
                viewBox={`0 0 ${W} ${H}`}
                className="block h-[420px] w-full cursor-grab sm:h-[520px]"
                role="img"
                aria-label={t("nav_topology")}
              >
                <defs>
                  <linearGradient id="topoEdge" x1="0" y1="0" x2="1" y2="0">
                    <stop offset="0%" stopColor="rgb(52 211 153 / 0.55)" />
                    <stop offset="100%" stopColor="rgb(148 163 184 / 0.35)" />
                  </linearGradient>
                </defs>
                <g transform={`translate(${offset.x} ${offset.y}) scale(${scale})`}>
                  <text x={40} y={26} textAnchor="end" className="fill-slate-500 text-[11px]">
                    {t("topology_iran_side")}
                  </text>
                  <text x={W - NODE_W - 40} y={26} className="fill-slate-500 text-[11px]">
                    {t("topology_foreign_side")}
                  </text>

                  {edges.map((e) => {
                    const a = e.iran ? iranPos.get(e.iran) : null;
                    const b = e.foreign ? foreignPos.get(e.foreign) : null;
                    if (!a || !b) return null;
                    const on = selected === e.tunnel;
                    return (
                      <g key={`e-${e.tunnel}`}>
                        <path
                          d={edgePath(a, b)}
                          fill="none"
                          stroke={on ? "#34d399" : "url(#topoEdge)"}
                          strokeWidth={on ? 2.6 : 1.6}
                          strokeDasharray={stateTone(e) === "good" ? undefined : "5 4"}
                          className="transition-[stroke-width] duration-150"
                        />
                        <path
                          d={edgePath(a, b)}
                          fill="none"
                          stroke="transparent"
                          strokeWidth={16}
                          className="cursor-pointer"
                          data-node="edge"
                          onClick={() => setSelected(e.tunnel)}
                          role="button"
                          tabIndex={0}
                          aria-label={`${e.tunnel} ${e.subnet ?? ""}`}
                          onKeyDown={(ev) => {
                            if (ev.key === "Enter" || ev.key === " ") setSelected(e.tunnel);
                          }}
                        />
                        <text
                          x={(a.x + NODE_W + b.x) / 2}
                          y={
                            (a.y + b.y) / 2 +
                            NODE_H / 2 -
                            8 +
                            ((labelOffset.get(e.tunnel) ?? 0) - ((groupSize.get(`${e.iran}|${e.foreign}`) ?? 1) - 1) / 2) * 15
                          }
                          textAnchor="middle"
                          className="pointer-events-none fill-slate-400 text-[10px]"
                        >
                          {e.tunnel}
                        </text>
                      </g>
                    );
                  })}

                  {iran.map((s) => {
                    const p = iranPos.get(s.id)!;
                    return (
                      <g key={s.id} data-node="server" transform={`translate(${p.x} ${p.y})`}>
                        <rect
                          width={NODE_W}
                          height={NODE_H}
                          rx={12}
                          className="fill-slate-900/80 stroke-white/10"
                          strokeWidth={1}
                        />
                        <text x={12} y={22} className="fill-slate-100 text-[12px] font-semibold">
                          {s.id}
                        </text>
                        <text x={12} y={38} className="fill-slate-400 text-[10px]">
                          {s.public_ip}
                        </text>
                        <text x={12} y={52} className="fill-slate-500 text-[9px]">
                          {s.status}
                        </text>
                      </g>
                    );
                  })}

                  {foreign.map((s) => {
                    const p = foreignPos.get(s.id)!;
                    return (
                      <g key={s.id} data-node="server" transform={`translate(${p.x} ${p.y})`}>
                        <rect
                          width={NODE_W}
                          height={NODE_H}
                          rx={12}
                          className="fill-slate-900/80 stroke-white/10"
                          strokeWidth={1}
                        />
                        <text x={12} y={22} className="fill-slate-100 text-[12px] font-semibold">
                          {s.id}
                        </text>
                        <text x={12} y={38} className="fill-slate-400 text-[10px]">
                          {s.public_ip}
                        </text>
                        <text x={12} y={52} className="fill-slate-500 text-[9px]">
                          {edges.filter((e) => e.foreign === s.id).length} {t("server_tunnels")}
                        </text>
                      </g>
                    );
                  })}
                </g>
              </svg>
              <p className="pointer-events-none absolute bottom-2 start-3 text-[11px] text-slate-500">
                {t("topology_hint")}
              </p>
            </div>
          </section>

          <aside className="space-y-3">
            <div className="card p-4">
              <h2 className="text-sm font-semibold text-slate-200">{t("topology_selected")}</h2>
              {selectedEdge ? (
                <dl className="mt-3 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-slate-500">{t("name")}</dt>
                    <dd className="mono text-slate-200">{selectedEdge.tunnel}</dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-slate-500">{t("tunnel_iran_server")}</dt>
                    <dd className="mono text-slate-300">{selectedEdge.iran ?? "—"}</dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-slate-500">{t("tunnel_foreign_server")}</dt>
                    <dd className="mono text-slate-300">{selectedEdge.foreign ?? "—"}</dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-slate-500">/30</dt>
                    <dd className="mono text-slate-300" dir="ltr">
                      {selectedEdge.subnet ?? "—"}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-slate-500">{t("status")}</dt>
                    <dd className="text-slate-300">{selectedEdge.service ?? selectedEdge.status}</dd>
                  </div>
                </dl>
              ) : (
                <p className="mt-2 text-xs text-slate-500">{t("topology_hint")}</p>
              )}
            </div>

            <div className="card p-4">
              <h2 className="text-sm font-semibold text-slate-200">{t("servers_count")}</h2>
              <ul className="mt-2 space-y-1 text-xs text-slate-400">
                {[...iran, ...foreign].map((s) => (
                  <li key={s.id} className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5">
                      <span
                        aria-hidden
                        className={
                          "h-1.5 w-1.5 rounded-full " +
                          (s.role === "iran" ? "bg-signal-accent" : "bg-slate-500")
                        }
                      />
                      <span className="mono text-slate-300">{s.id}</span>
                    </span>
                    <span className="text-2xs text-slate-500">
                      {s.role === "iran" ? t("server_role_iran") : t("server_role_foreign")}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}

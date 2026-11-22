"use client";
// Small chart kit, built to the dataviz rules: thin marks (10px bars, 4px rounded data end,
// square at the baseline), one baseline, a name and a figure on every row (so no value is
// tooltip-only), recessive chrome, and a hover/focus tooltip where the value leads.
// Single-series bars use --chart-1; severity bars use their reserved tokens with labels.
import * as React from "react";
import { cn } from "@/lib/utils";

export interface MeterRow {
  key: string;
  label: React.ReactNode;
  /** Plain-text name for the tooltip and the accessible label. */
  name: string;
  value: number;
  color?: string;
  /** Small identity mark beside the name (a role colour, say). Never colours text. */
  swatch?: string;
  /** Extra tooltip lines. */
  detail?: string[];
}

function Tooltip({ x, y, value, name, color, detail }: { x: number; y: number; value: string; name: string; color: string; detail?: string[] }) {
  return (
    <div role="tooltip" className="pointer-events-none absolute z-30 min-w-[150px] -translate-x-1/2 -translate-y-[calc(100%+10px)] rounded-[10px] border border-border bg-popover px-3 py-2 shadow-[0_12px_32px_-12px_rgba(0,0,0,.55)]"
      style={{ left: x, top: y }}>
      <div className="text-[15px] font-semibold text-foreground">{value}</div>
      <div className="mt-0.5 flex items-center gap-1.5 text-[12px] text-muted-foreground">
        <span className="inline-block h-[2px] w-3 rounded-full" style={{ background: color }} />
        {name}
      </div>
      {detail?.length ? <div className="mt-1.5 space-y-0.5 border-t border-border pt-1.5 text-[11.5px] text-muted-foreground">{detail.map((d) => <div key={d}>{d}</div>)}</div> : null}
    </div>
  );
}

/** Name, bar and figure per row, bars on one baseline. Rows keep the order given. */
export function MeterList({ rows, format = (n) => n.toLocaleString(), max, ariaLabel, labelWidth = 132, className, onSelect }: {
  rows: MeterRow[]; format?: (n: number) => string; max?: number; ariaLabel: string; labelWidth?: number; className?: string; onSelect?: (key: string) => void;
}) {
  const ref = React.useRef<HTMLDivElement>(null);
  const [tip, setTip] = React.useState<{ row: MeterRow; x: number; y: number } | null>(null);
  const top = Math.max(max ?? 0, ...rows.map((r) => r.value), 0) || 1;
  const show = (row: MeterRow, el: HTMLElement, clientX?: number) => {
    const box = ref.current?.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    if (!box) return;
    setTip({ row, x: (clientX ?? r.left + r.width / 2) - box.left, y: r.top - box.top });
  };
  return (
    <div ref={ref} className={cn("relative", className)} role="list" aria-label={ariaLabel} onPointerLeave={() => setTip(null)}>
      {rows.map((row) => {
        const pct = Math.max(0, row.value) / top;
        const color = row.color ?? "var(--chart-1)";
        const Comp = onSelect ? "button" : "div";
        return (
          <Comp key={row.key} role="listitem" type={onSelect ? "button" : undefined} tabIndex={onSelect ? undefined : 0}
            aria-label={`${row.name}: ${format(row.value)}`}
            onClick={onSelect ? () => onSelect(row.key) : undefined}
            onPointerMove={(e: React.PointerEvent<HTMLElement>) => show(row, e.currentTarget, e.clientX)}
            onFocus={(e: React.FocusEvent<HTMLElement>) => show(row, e.currentTarget)}
            onBlur={() => setTip(null)}
            className="group grid w-full items-center gap-3 rounded-[8px] px-1.5 py-[5px] text-left outline-none transition-colors hover:bg-accent/50 focus-visible:bg-accent/60"
            style={{ gridTemplateColumns: `${labelWidth}px minmax(0,1fr) auto` }}>
            <span className="flex min-w-0 items-center gap-2 text-[13px] text-foreground">
              {row.swatch ? <span className="size-2 shrink-0 rounded-full" style={{ background: row.swatch }} /> : null}
              <span className="truncate">{row.label}</span>
            </span>
            <span className="relative h-[10px]">
              <span className="absolute inset-y-0 left-0 rounded-r-[4px] transition-[width,filter] duration-500 ease-out group-hover:brightness-110"
                style={{ width: `${pct * 100}%`, minWidth: row.value > 0 ? 3 : 0, background: color }} />
            </span>
            <span className="min-w-[44px] text-right text-[12.5px] tabular text-muted-foreground">{format(row.value)}</span>
          </Comp>
        );
      })}
      {tip ? <Tooltip x={tip.x} y={tip.y} value={format(tip.row.value)} name={tip.row.name} color={tip.row.color ?? "var(--chart-1)"} detail={tip.row.detail} /> : null}
    </div>
  );
}

const SEVERITIES = ["Critical", "High", "Medium", "Low"] as const;

/** Confirmed bugs by severity: fixed order, reserved severity colours, every row labelled. */
export function SeverityBars({ counts, className }: { counts: Partial<Record<string, number>>; className?: string }) {
  const total = SEVERITIES.reduce((n, s) => n + (counts[s] ?? 0), 0);
  return (
    <MeterList className={className} ariaLabel="Confirmed bugs by severity" labelWidth={86}
      rows={SEVERITIES.map((s) => ({
        key: s, name: `${s} bugs`, label: s, value: counts[s] ?? 0, color: `var(--sev-${s.toLowerCase()})`,
        detail: total ? [`${Math.round(((counts[s] ?? 0) / total) * 100)}% of ${total} confirmed`] : undefined,
      }))} />
  );
}

/** Spend against the budget. The fill carries the state (accent, then warning past 70%,
 *  danger past 85%); the track is a lighter step of the same ramp. */
export function BudgetMeter({ used, budget, className }: { used: number; budget?: number | null; className?: string }) {
  if (!budget) return null;
  const pct = Math.min(1, used / budget);
  const fill = pct > 0.85 ? "var(--fail)" : pct > 0.7 ? "var(--review)" : "var(--chart-1)";
  return (
    <div className={cn("relative h-2 w-full rounded-full", className)} style={{ background: "var(--chart-track)" }} role="meter" aria-valuemin={0} aria-valuemax={budget} aria-valuenow={Number(used.toFixed(4))} aria-label="Budget used">
      <div className="absolute inset-y-0 left-0 rounded-full transition-[width] duration-700 ease-out" style={{ width: `${pct * 100}%`, background: fill }} />
    </div>
  );
}

/** Stat tile: sentence-case label, a proportional-figure value, an optional sub line. */
export function StatTile({ label, value, sub, className, children }: { label: string; value: React.ReactNode; sub?: React.ReactNode; className?: string; children?: React.ReactNode }) {
  return (
    <div className={cn("rounded-[22px] border border-border bg-secondary/60 px-4 py-3.5 transition-transform duration-300 hover:-translate-y-0.5", className)}>
      <div className="text-[12px] text-muted-foreground">{label}</div>
      <div className="mt-1 truncate font-display text-[22px] font-semibold leading-tight text-foreground">{value}</div>
      {sub ? <div className="mt-0.5 text-[12px] text-muted-foreground">{sub}</div> : null}
      {children}
    </div>
  );
}

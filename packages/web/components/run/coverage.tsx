"use client";
// Coverage matrix: features down the side, test types across. Every status has its own
// icon shape as well as its colour, and the legend names them, so nothing relies on
// colour alone.
import { Ban, Check, HelpCircle, Minus, X } from "lucide-react";
import { cn } from "@/lib/utils";

type Status = "passed" | "failed" | "blocked" | "review" | "notrun";
const STATUS: Record<Status, { label: string; icon: typeof Check; color: string }> = {
  passed: { label: "Passed", icon: Check, color: "var(--pass)" },
  failed: { label: "Failed", icon: X, color: "var(--fail)" },
  blocked: { label: "Blocked", icon: Ban, color: "var(--blocked)" },
  review: { label: "Needs review", icon: HelpCircle, color: "var(--review)" },
  notrun: { label: "Not run", icon: Minus, color: "var(--not-run)" },
};

export function coverageStatus(v: string | undefined): Status {
  const k = (v ?? "").trim().toLowerCase();
  if (/^pass|^ok|^yes/.test(k)) return "passed";
  if (/^fail|^bug/.test(k)) return "failed";
  if (/block/.test(k)) return "blocked";
  if (/review|partial|warn|flaky/.test(k)) return "review";
  return "notrun";
}

export function CoverageMatrix({ coverage, className }: { coverage: { columns: string[]; rows: { feature: string; cells: Record<string, string> }[] }; className?: string }) {
  const counts: Record<Status, number> = { passed: 0, failed: 0, blocked: 0, review: 0, notrun: 0 };
  for (const r of coverage.rows) for (const c of coverage.columns) counts[coverageStatus(r.cells[c])]++;
  return (
    <div className={cn("space-y-3", className)}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[12.5px] text-muted-foreground">
        {(Object.keys(STATUS) as Status[]).map((s) => {
          const S = STATUS[s];
          return (
            <span key={s} className="inline-flex items-center gap-1.5">
              <span className="grid size-[18px] place-items-center rounded-[5px]" style={{ background: `color-mix(in oklab, ${S.color} 16%, transparent)`, color: S.color }}><S.icon className="size-3" strokeWidth={2.6} /></span>
              {S.label} <span className="tabular text-foreground">{counts[s]}</span>
            </span>
          );
        })}
      </div>
      {/* relative: keeps the sr-only labels inside this scroller, so a wide matrix never widens the page */}
      <div className="relative overflow-x-auto rounded-[12px] border border-border">
        <table className="w-full border-collapse text-[12.5px]">
          <thead>
            <tr className="bg-secondary/60">
              <th scope="col" className="sticky left-0 z-10 min-w-[170px] bg-secondary px-3 py-2 text-left font-semibold">Feature</th>
              {coverage.columns.map((c) => <th key={c} scope="col" className="min-w-[64px] px-1.5 py-2 text-center text-[11.5px] font-medium leading-tight text-muted-foreground">{c}</th>)}
            </tr>
          </thead>
          <tbody>
            {coverage.rows.map((r) => (
              <tr key={r.feature} className="border-t border-border">
                <th scope="row" className="sticky left-0 z-10 bg-card px-3 py-1.5 text-left font-medium">{r.feature}</th>
                {coverage.columns.map((c) => {
                  const s = coverageStatus(r.cells[c]);
                  const S = STATUS[s];
                  return (
                    <td key={c} className="px-1.5 py-1.5 text-center" title={`${r.feature} · ${c}: ${r.cells[c] ?? "Not run"}`}>
                      <span className="mx-auto grid size-7 place-items-center rounded-[7px]" style={{ background: s === "notrun" ? "transparent" : `color-mix(in oklab, ${S.color} 16%, transparent)`, color: S.color }}>
                        <S.icon className={cn("size-3.5", s === "notrun" && "opacity-60")} strokeWidth={2.6} aria-hidden />
                        <span className="sr-only">{r.cells[c] ?? "Not run"}</span>
                      </span>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

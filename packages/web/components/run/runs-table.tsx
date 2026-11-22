"use client";
// One table for every list of runs (Runs, a project's runs, pull requests). The first cell
// is the link; the whole row is clickable for mouse users. Bug counts are written out by
// severity, so nothing depends on colour.
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FileText } from "lucide-react";
import type { RunSummary, Severity } from "@/lib/types";
import { ago, cn, duration, money, runTitle } from "@/lib/utils";
import { Badge } from "@/components/ui/primitives";
import { StatusPill, VerdictBadge } from "@/components/ui/status";
import { Tip } from "@/components/ui/overlay";

const SEVS: Severity[] = ["Critical", "High", "Medium", "Low"];

export const kindLabel = (r: Pick<RunSummary, "kind" | "prNumber">) =>
  r.kind === "full" ? "Full run" : r.kind === "smoke" ? "Smoke run" : r.kind === "regression" ? "Regression" : r.kind === "pr" ? (r.prNumber ? `PR #${r.prNumber}` : "Branch run") : r.kind;

export function SeverityLine({ severity, className }: { severity: Partial<Record<Severity, number>>; className?: string }) {
  const parts = SEVS.filter((s) => (severity[s] ?? 0) > 0);
  if (!parts.length) return null;
  return (
    <span className={cn("inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-muted-foreground", className)}>
      {parts.map((s) => (
        <span key={s} className="inline-flex items-center gap-1">
          <span className="size-1.5 rounded-full" style={{ background: `var(--sev-${s.toLowerCase()})` }} aria-hidden />
          {severity[s]} {s}
        </span>
      ))}
    </span>
  );
}

export function RunState({ run }: { run: RunSummary }) {
  if (run.status === "running") return <StatusPill status="running" />;
  if (run.verdict) return <VerdictBadge verdict={run.verdict} />;
  return <StatusPill status={run.status} />;
}

export function RunsTable({ runs, showProject = true, className }: { runs: RunSummary[]; showProject?: boolean; className?: string }) {
  const router = useRouter();
  return (
    <div className={cn("overflow-x-auto rounded-[14px] border border-border", className)}>
      <table className="w-full border-collapse text-[13px]">
        <thead>
          <tr className="bg-secondary/60 text-left text-[12px] text-muted-foreground">
            <th scope="col" className="px-4 py-2.5 font-medium">Run</th>
            {showProject ? <th scope="col" className="px-3 py-2.5 font-medium">Project</th> : null}
            <th scope="col" className="px-3 py-2.5 font-medium">Type</th>
            <th scope="col" className="px-3 py-2.5 font-medium">Result</th>
            <th scope="col" className="px-3 py-2.5 font-medium">Bugs</th>
            <th scope="col" className="px-3 py-2.5 text-right font-medium">Cost</th>
            <th scope="col" className="px-3 py-2.5 text-right font-medium">Took</th>
            <th scope="col" className="w-12 px-3 py-2.5"><span className="sr-only">Report</span></th>
          </tr>
        </thead>
        <tbody>
          {runs.map((r) => {
            const took = r.startedAt && r.endedAt ? duration(Date.parse(r.endedAt) - Date.parse(r.startedAt)) : r.status === "running" ? "running" : "-";
            return (
              <tr key={r.id} onClick={(e) => { if (!(e.target as HTMLElement).closest("a,button")) router.push(`/runs/${r.id}`); }}
                className="cursor-pointer border-t border-border transition-colors hover:bg-accent/40">
                <td className="px-4 py-3">
                  <Link href={`/runs/${r.id}`} className="font-medium text-foreground hover:text-accent-text">{runTitle(r.id)}</Link>
                  <div className="mt-0.5 text-[12px] text-muted-foreground">{ago(r.startedAt)}{r.target ? <> · <span className="font-mono text-[11.5px]">{r.target.replace(/^https?:\/\//, "")}</span></> : null}</div>
                </td>
                {showProject ? <td className="px-3 py-3"><span className="line-clamp-1">{r.project}</span></td> : null}
                <td className="px-3 py-3">
                  <div className="flex flex-wrap items-center gap-1">
                    <Badge tone="neutral">{kindLabel(r)}</Badge>
                    {r.mode === "claude-code" ? <Badge tone="neutral">Claude Code</Badge> : null}
                  </div>
                </td>
                <td className="px-3 py-3"><RunState run={r} /></td>
                <td className="px-3 py-3">
                  <div className="font-semibold tabular">{r.findings.bugs}<span className="ml-1 text-[12px] font-normal text-muted-foreground">{r.findings.bugs === 1 ? "bug" : "bugs"}{r.findings.needsReview ? `, ${r.findings.needsReview} to review` : ""}</span></div>
                  <SeverityLine severity={r.severity} />
                </td>
                <td className="px-3 py-3 text-right tabular">
                  <div>{money(r.costUsd)}</div>
                  {r.budgetUsd ? <div className="text-[11.5px] text-muted-foreground">of {money(r.budgetUsd)}</div> : null}
                </td>
                <td className="px-3 py-3 text-right font-mono text-[12.5px] tabular text-muted-foreground">{took}</td>
                <td className="px-3 py-3 text-right">
                  {r.hasReport ? (
                    <Tip content="Open the report">
                      <Link href={`/runs/${r.id}/report`} aria-label={`Report for ${runTitle(r.id)}`} className="inline-grid size-8 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground">
                        <FileText className="size-4" />
                      </Link>
                    </Tip>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

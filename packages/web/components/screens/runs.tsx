"use client";
// Every run on this computer, newest first, from the dashboard, the CLI or Claude Code.
import * as React from "react";
import Link from "next/link";
import { History, Play } from "lucide-react";
import type { RunSummary } from "@/lib/types";
import { useApi } from "@/lib/api";
import { Page, PageHeader } from "@/components/shell/app-shell";
import { Button } from "@/components/ui/button";
import { Callout, Empty, Select, Skeleton } from "@/components/ui/primitives";
import { Segmented } from "@/components/motion/segmented";
import { RunsTable } from "@/components/run/runs-table";

type StateFilter = "all" | "running" | "finished" | "stopped";
type KindFilter = "all" | "full" | "smoke" | "regression" | "pr";

export function RunsScreen() {
  const { data, error, loading } = useApi<RunSummary[]>("/api/runs", { refreshMs: 5000 });
  const [state, setState] = React.useState<StateFilter>("all");
  const [kind, setKind] = React.useState<KindFilter>("all");
  const [project, setProject] = React.useState("all");
  const runs = data ?? [];
  const projects = [...new Set(runs.map((r) => r.project))];
  const shown = runs.filter((r) =>
    (state === "all" || (state === "stopped" ? r.status === "stopped" || r.status === "interrupted" : r.status === state)) &&
    (kind === "all" || r.kind === kind) &&
    (project === "all" || r.project === project));
  const count = (f: (r: RunSummary) => boolean) => runs.filter(f).length;

  return (
    <Page wide>
      <PageHeader title="Runs" description="Every run on this computer, from the dashboard, the CLI or Claude Code. Open one to replay it and watch the team work."
        actions={<Button asChild><Link href="/runs/new"><Play className="fill-current" /> New run</Link></Button>} />
      {error ? <Callout tone="error" title="Could not load runs" className="mb-4">{error}</Callout> : null}
      {runs.length ? (
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <Segmented ariaLabel="Filter by state" size="sm" value={state} onChange={setState} options={[
            { id: "all", label: `All ${runs.length}` },
            { id: "running", label: `Running ${count((r) => r.status === "running")}` },
            { id: "finished", label: `Finished ${count((r) => r.status === "finished")}` },
            { id: "stopped", label: `Stopped ${count((r) => r.status === "stopped" || r.status === "interrupted")}` },
          ]} />
          <Segmented ariaLabel="Filter by type" size="sm" value={kind} onChange={setKind} options={[
            { id: "all", label: "Any type" }, { id: "full", label: "Full" }, { id: "smoke", label: "Smoke" }, { id: "regression", label: "Regression" }, { id: "pr", label: "Pull requests" },
          ]} />
          {projects.length > 1 ? (
            <Select aria-label="Filter by project" value={project} onChange={(e) => setProject(e.target.value)} className="h-9 w-[220px]">
              <option value="all">All projects</option>
              {projects.map((p) => <option key={p} value={p}>{p}</option>)}
            </Select>
          ) : null}
        </div>
      ) : null}
      {loading && !data ? <Skeleton className="h-[320px] rounded-[14px]" /> : shown.length ? <RunsTable runs={shown} /> : runs.length ? (
        <Empty title="Nothing matches those filters">Try another state or type.</Empty>
      ) : (
        <Empty icon={<History />} title="No runs yet" action={<Button asChild><Link href="/runs/new"><Play className="fill-current" /> Start a run</Link></Button>}>
          Start one here, from the CLI with <span className="font-mono text-[12.5px]">tripwire run</span>, or in Claude Code by saying &quot;Tripwire, test my app&quot;.
        </Empty>
      )}
    </Page>
  );
}

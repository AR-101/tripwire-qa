"use client";
// Saved journeys on the Saved tests page: journeys both browser engines agreed on, replayed
// by code. No model, no bill, the same answer every time.
import * as React from "react";
import Link from "next/link";
import { Bug, Check, ChevronDown, CircleDashed, Play, Route, Wrench, X, Zap } from "lucide-react";
import type { SavedJourney } from "@/lib/types";
import { api, useApi } from "@/lib/api";
import { cn, runTitle } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge, Callout, Card, Skeleton } from "@/components/ui/primitives";
import { SpringButton } from "@/components/motion/spring-button";
import { useToast } from "@/components/motion/toast";

type Outcome = NonNullable<SavedJourney["last"]>["outcome"];
const OUTCOME: Record<Outcome, { label: string; tone: "pass" | "fail"; icon: React.ReactNode }> = {
  "still works": { label: "Still works", tone: "pass", icon: <Check className="size-3" strokeWidth={3} /> },
  "broke": { label: "Broke", tone: "fail", icon: <X className="size-3" strokeWidth={3} /> },
  "bug still there": { label: "Bug still there", tone: "fail", icon: <Bug className="size-3" /> },
  "bug no longer shows": { label: "Bug is gone", tone: "pass", icon: <Check className="size-3" strokeWidth={3} /> },
};

function OutcomeBadge({ j }: { j: SavedJourney }) {
  if (!j.last) return <Badge tone="notrun"><CircleDashed className="size-3" /> Not replayed yet</Badge>;
  const o = OUTCOME[j.last.outcome];
  return <Badge tone={o.tone}>{o.icon} {o.label}</Badge>;
}

function JourneyCard({ j, busy, onReplay, onRepair }: { j: SavedJourney; busy: boolean; onReplay: () => void; onRepair: () => void }) {
  const [open, setOpen] = React.useState(false);
  const steps = open ? j.steps : j.steps.slice(0, 3);
  const failedAt = j.last && !j.last.good && j.kind === "flow" ? j.last.failedStep : undefined;
  return (
    <Card className="flex w-full flex-col p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="break-words text-[14px] font-semibold leading-snug">{j.name}</h3>
          <p className="mt-0.5 flex items-center gap-1.5 text-[12.5px] text-muted-foreground">
            {j.kind === "bug" ? <><Bug className="size-3.5" /> Reproduces a bug</> : <><Route className="size-3.5" /> A flow that should keep working</>}
          </p>
        </div>
        <OutcomeBadge j={j} />
      </div>
      <ol className="mt-3 space-y-1.5">
        {steps.map((s, i) => (
          <li key={i} className={cn("flex gap-2.5 text-[12.5px] leading-snug", failedAt?.n === i + 1 && "text-fail")}>
            <span className={cn("mt-px grid size-5 shrink-0 place-items-center rounded-full border border-border bg-secondary text-[10.5px] text-muted-foreground", failedAt?.n === i + 1 && "border-fail/50 text-fail")}>{i + 1}</span>
            <span className="min-w-0 break-words">{s}</span>
          </li>
        ))}
      </ol>
      {j.steps.length > 3 ? (
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open}
          className="mt-1.5 inline-flex items-center gap-1 self-start text-[12px] text-muted-foreground hover:text-foreground">
          <ChevronDown className={cn("size-3.5 transition-transform", open && "rotate-180")} /> {open ? "Fewer steps" : `All ${j.steps.length} steps`}
        </button>
      ) : null}
      {failedAt ? <p className="mt-3 rounded-[10px] bg-fail/10 px-3 py-2 text-[12.5px] text-fail">Stopped at step {failedAt.n}: {failedAt.detail}</p> : null}
      {j.last?.outcome === "bug no longer shows" ? <p className="mt-3 rounded-[10px] bg-pass/10 px-3 py-2 text-[12.5px] text-pass">The bug did not show this time. Check the fix before you call it done.</p> : null}
      {j.last?.repairs.length ? (
        <div className="mt-3 rounded-[10px] border border-border px-3 py-2 text-[12.5px]">
          <p className="flex items-center gap-1.5 font-medium"><Wrench className="size-3.5" /> The page changed, so {j.last.repairs.length === 1 ? "one step was" : `${j.last.repairs.length} steps were`} found another way</p>
          <ul className="mt-1 space-y-0.5 text-muted-foreground">{j.last.repairs.map((r) => <li key={r.step}>Step {r.step}: {r.to} instead of {r.from}</li>)}</ul>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" disabled={busy} onClick={onRepair}>Save the new way</Button>
            <span className="text-[12px] text-muted-foreground">What the journey expects never changes.</span>
          </div>
        </div>
      ) : null}
      <div className="mt-auto pt-3">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-border pt-3 text-[12px] text-muted-foreground">
          <Link href={`/runs/${j.runId}/report`} className="hover:text-foreground hover:underline">Saved in {runTitle(j.runId)}</Link>
          {j.last ? <><span aria-hidden>·</span><span>checked {new Date(j.last.at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} in {(j.last.ms / 1000).toFixed(1)}s</span></> : null}
          <Button size="sm" variant="ghost" className="ml-auto" disabled={busy} onClick={onReplay}><Play className="fill-current" /> Replay</Button>
        </div>
      </div>
    </Card>
  );
}

export function JourneysSection() {
  const toast = useToast();
  const { data, error, loading, reload } = useApi<SavedJourney[]>("/api/journeys", { refreshMs: 15000 });
  const [busy, setBusy] = React.useState<string | null>(null);
  const [err, setErr] = React.useState<string | null>(null);
  const journeys = data ?? [];
  const bad = journeys.filter((j) => j.last && !j.last.good);

  const replay = async (ids: string[] | undefined, repair = false) => {
    setBusy(ids?.[0] ?? "all");
    setErr(null);
    try {
      const r = await api<{ journeys: SavedJourney[] }>("/api/journeys/replay", { method: "POST", json: { ids, repair } });
      const wrong = r.journeys.filter((j) => j.last && !j.last.good).length;
      toast(repair
        ? { title: "Saved the new way", body: "The journey finds that element the new way from now on.", tone: "success" }
        : wrong
          ? { title: `${wrong} of ${r.journeys.length} need a look`, body: "Open the cards marked in red.", tone: "error" }
          : { title: r.journeys.length === 1 ? "All good" : `All ${r.journeys.length} are good`, body: "Checked by code. No model was used.", tone: "success" });
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
      void reload();
    }
  };

  if (loading && !data) return <div className="mb-8 grid gap-3 md:grid-cols-2 xl:grid-cols-3">{[0, 1].map((i) => <Skeleton key={i} className="h-[200px] rounded-[22px]" />)}</div>;
  return (
    <section aria-labelledby="journeys-title" className="mb-10">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="journeys-title" className="flex items-center gap-2 text-[17px] font-semibold"><Zap className="size-4 text-primary" /> Instant checks</h2>
          <p className="mt-0.5 max-w-[640px] text-[13px] text-muted-foreground">Journeys two browsers agreed on. Replaying them takes seconds and costs nothing, because no AI model is involved.</p>
        </div>
        {journeys.length ? <SpringButton disabled={busy !== null} onClick={() => void replay(undefined)}><Play className="fill-current" /> {busy === "all" ? "Replaying" : journeys.length === 1 ? "Replay it" : `Replay all ${journeys.length}`}</SpringButton> : null}
      </div>
      {error ? <Callout tone="error" title="Could not load the journeys" className="mb-3">{error}</Callout> : null}
      {err ? <Callout tone="error" title="The replay did not finish" className="mb-3">{err}</Callout> : null}
      {bad.length ? <Callout tone="warn" className="mb-3" title={`${bad.length} journey${bad.length === 1 ? " needs" : "s need"} a look`}>A flow broke, or a bug is still there. The card shows the step.</Callout> : null}
      {journeys.length ? (
        <div className="grid items-stretch gap-3 md:grid-cols-2 xl:grid-cols-3">
          {journeys.map((j) => <JourneyCard key={j.id} j={j} busy={busy !== null} onReplay={() => void replay([j.id])} onRepair={() => void replay([j.id], true)} />)}
        </div>
      ) : (
        <Card className="p-5 text-[13px] text-muted-foreground">
          None yet. During a run, when a tester checks a journey in a second browser and both agree, it is saved here on its own.
        </Card>
      )}
    </section>
  );
}

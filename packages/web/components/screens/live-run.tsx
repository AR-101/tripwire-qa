"use client";
// Live Run: the QA Floor in the middle, a top bar with progress, tokens, cost, time and
// Stop, the findings board / activity feed / Reporter chat on the right, and Overview,
// Team, Coverage and Cost tabs under the floor. Finished runs open as a replay.
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, Bug, Coins, LayoutGrid, Radio, Square, Timer, Users, Warehouse, WifiOff } from "lucide-react";
import type { Moment, RunModel } from "@/lib/run-state";
import type { RunDetail } from "@/lib/types";
import { api, useApi } from "@/lib/api";
import { useRun } from "@/lib/use-run";
import { cn, compact, duration, money, runTitle } from "@/lib/utils";
import { Page } from "@/components/shell/app-shell";
import { Button } from "@/components/ui/button";
import { Badge, Card, Empty, Skeleton } from "@/components/ui/primitives";
import { ModeBadge, StatusPill, VerdictBadge } from "@/components/ui/status";
import { SpringButton } from "@/components/motion/spring-button";
import { SpringTabs, TabPanel } from "@/components/motion/spring-tabs";
import { CountUp } from "@/components/motion/count-up";
import { useToast } from "@/components/motion/toast";
import { VerdictReveal } from "@/components/motion/stamps";
import { QAFloor } from "@/components/floor/qa-floor";
import { ReplayBar } from "@/components/floor/replay-bar";
import { ACTIVITY, deskName, roleOf } from "@/components/floor/roles";
import { BudgetMeter, MeterList, SeverityBars, StatTile } from "@/components/charts/meter-list";
import { ActivityFeed, AgentDialog, FindingsList, ImageLightbox, ReporterChat, TeamTree, type FeedFilter } from "@/components/run/panels";
import { CoverageMatrix } from "@/components/run/coverage";
import { CrowdPanel } from "@/components/run/challenge";
import { AgentCards, ColorTile, StageTrack, TeamRing, stageLine, stageOf } from "@/components/run/agent-cards";
import { Segmented } from "@/components/motion/segmented";

function useTicker(on: boolean, ms = 1000) {
  const [, set] = React.useState(0);
  React.useEffect(() => {
    if (!on) return;
    const t = setInterval(() => set((n) => n + 1), ms);
    return () => clearInterval(t);
  }, [on, ms]);
}

/** Toasts for snapped bugs and the verdict overlay, from moments fresher than 3 s. */
function useMomentReactions(model: RunModel, version: number, onVerdict: (v: string) => void) {
  const toast = useToast();
  const seen = React.useRef<{ model: RunModel; id: number } | null>(null);
  React.useEffect(() => {
    if (seen.current?.model !== model) seen.current = { model, id: 0 };
    const now = Date.now();
    const fresh = model.moments.filter((m) => m.id > seen.current!.id && now - m.wall < 3000);
    if (model.moments.length) seen.current.id = model.moments[model.moments.length - 1].id;
    for (const m of fresh as Moment[]) {
      if (m.kind === "snap") toast({ title: `Tripwire! ${m.findingId} is ${m.severity ? `a ${m.severity} bug` : "a bug"}`, body: m.title, tone: "bug" });
      if (m.kind === "verdict") onVerdict(m.verdict);
    }
  }, [model, version, toast, onVerdict]);
}

export function LiveRunScreen({ id }: { id: string }) {
  const router = useRouter();
  const toast = useToast();
  const { model, version, summary, mode, error, connected, replay, refreshSummary } = useRun(id);
  const live = mode === "live" && summary?.status === "running";
  const { data: detail, reload: reloadDetail } = useApi<RunDetail>(mode === "loading" || mode === "missing" ? null : `/api/runs/${id}`, { refreshMs: live ? 10000 : undefined });
  const [selected, setSelected] = React.useState<string>();
  const [shot, setShot] = React.useState<string | null>(null);
  const [tab, setTab] = React.useState("overview");
  const [side, setSide] = React.useState("board");
  const [feedFilter, setFeedFilter] = React.useState<FeedFilter>("all");
  const [verdict, setVerdict] = React.useState<string | null>(null);
  const [stopping, setStopping] = React.useState(false);
  // Cards or the office floor. The choice is remembered on this computer.
  const [view, setViewState] = React.useState<"cards" | "office">("cards");
  React.useEffect(() => { try { if (localStorage.getItem("tw-run-view") === "office") setViewState("office"); } catch {} }, []);
  const setView = (v: "cards" | "office") => { setViewState(v); try { localStorage.setItem("tw-run-view", v); } catch {} };
  useTicker(live);
  useMomentReactions(model, version, React.useCallback((v: string) => setVerdict(v), []));

  // When a live run finishes, refresh the detail (report files, coverage) once.
  const wasLive = React.useRef(false);
  React.useEffect(() => {
    if (live) wasLive.current = true;
    else if (wasLive.current && summary && summary.status !== "running") { wasLive.current = false; void reloadDetail(); }
  }, [live, summary, reloadDetail]);

  if (mode === "missing") {
    return (
      <Page>
        <Empty title="That run is not here" action={<Button asChild variant="secondary"><Link href="/runs">Back to runs</Link></Button>}>
          {error ?? "There is no folder for it in tripwire-runs."}
        </Empty>
      </Page>
    );
  }
  if (mode === "loading" || !summary) {
    return (
      <Page wide>
        <Skeleton className="mb-4 h-16 w-full rounded-[22px]" />
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_360px]"><Skeleton className="aspect-[1120/600] w-full rounded-[18px]" /><Skeleton className="h-[540px] rounded-[18px]" /></div>
      </Page>
    );
  }

  const team = model.team;
  const findings = model.findings;
  const bugs = findings.filter((f) => f.type === "bug" && !f.duplicateOf);
  const sevCounts = bugs.reduce<Record<string, number>>((m, f) => { if (f.severity) m[f.severity] = (m[f.severity] ?? 0) + 1; return m; }, {});
  // The Lead has its own desk; "N busy of M" counts the testers only, same as the Overview tile.
  const busy = team.filter((a) => a.id !== "lead" && ACTIVITY[a.activity].busy).length;
  const startMs = model.startedAt ? Date.parse(model.startedAt) : summary.startedAt ? Date.parse(summary.startedAt) : undefined;
  const elapsed = mode === "replay" ? replay.clock.t : startMs ? (model.endedAt ? Date.parse(model.endedAt) : Date.now()) - startMs : 0;
  const cost = mode === "replay" ? model.costUsd : Math.max(model.costUsd, live ? 0 : summary.costUsd ?? 0);
  const tokens = mode === "replay" ? model.tokens : Math.max(model.tokens, summary.tokens ?? 0);
  const budget = summary.budgetUsd ?? detail?.cost?.budgetUsd ?? null;
  const shownVerdict = model.verdict ?? (mode === "replay" && replay.clock.t < replay.clock.duration ? undefined : summary.verdict ?? undefined);
  const notABug = new Set((detail?.feedback ?? []).filter((f) => f.verdict === "not_a_bug").map((f) => f.findingId));
  const project = summary.project;
  const kindLabel = summary.kind === "full" ? "Full run" : summary.kind === "smoke" ? "Smoke run" : summary.kind === "regression" ? "Regression run" : summary.kind === "pr" ? (summary.prNumber ? `PR #${summary.prNumber}` : "Branch run") : summary.kind;
  const selectedAgent = selected ? model.agents.get(selected) : undefined;
  const ended = mode === "replay" ? replay.clock.t >= replay.clock.duration : summary.status !== "running";
  const stage = stageOf(model, ended || !!model.verdict);
  const testers = Math.max(0, team.length - 1);

  const stop = async () => {
    setStopping(true);
    try {
      await api(`/api/runs/${id}/stop`, { method: "POST", json: {} });
      toast({ title: "Stopping the run", body: "Every agent and browser is shutting down.", tone: "info" });
      setTimeout(() => void refreshSummary(), 1500);
    } catch (e) {
      setStopping(false);
      toast({ title: "Could not stop the run", body: (e as Error).message, tone: "error" });
    }
  };

  return (
    <Page wide>
      {/* ---------- title row ---------- */}
      <div className="mb-5 flex items-center gap-4">
        <Link href="/runs" className="grid size-11 shrink-0 place-items-center rounded-full border border-border bg-card text-muted-foreground transition-[color,transform] hover:-translate-x-0.5 hover:text-foreground" aria-label="Back to runs"><ArrowLeft className="size-4" /></Link>
        <div className="min-w-0 flex-1">
          <h1 className="truncate font-display text-[28px] font-semibold leading-tight tracking-tight">{project}</h1>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[13px] text-muted-foreground">
            <Badge tone="neutral">{kindLabel}</Badge>
            {mode === "replay" ? <Badge tone="signal">Replay</Badge> : <StatusPill status={summary.status} />}
            <ModeBadge mode={summary.mode} />
            {shownVerdict ? <VerdictBadge verdict={shownVerdict} /> : null}
            <span className="ml-1 truncate">{runTitle(id)}{summary.target ? <> · {summary.target}</> : null}</span>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {live && summary.stoppable ? (
            <SpringButton variant="danger" disabled={stopping || model.stopping} onClick={() => void stop()}
              confirm={<><Square className="size-3.5 fill-current" /> Press again to stop</>}>
              <Square className="size-3.5 fill-current" /> {stopping || model.stopping ? "Stopping" : "Stop"}
            </SpringButton>
          ) : null}
          {summary.hasReport || detail?.report.html ? (
            <Button asChild variant={live ? "secondary" : "default"}><Link href={`/runs/${id}/report`}>Report <ArrowRight className="size-4" /></Link></Button>
          ) : null}
        </div>
      </div>

      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
        {/* ---------- left: floor, replay, tabs ---------- */}
        <div className="min-w-0 space-y-3">
          {/* what is happening, in one glance: the ring, a sentence and the five stages */}
          <Card className="flex flex-wrap items-center gap-x-7 gap-y-4 p-5">
            <TeamRing team={team} />
            <div className="min-w-[280px] flex-1">
              <div className="text-[12.5px] font-semibold text-muted-foreground">{mode === "replay" ? "Replaying this run" : live ? "Happening now" : "How it went"}</div>
              <p className="mt-1 font-display text-[24px] font-semibold leading-tight tracking-tight">{stageLine(model, stage, shownVerdict)}</p>
              <div className="mt-4 max-w-[560px]"><StageTrack stage={stage} /></div>
            </div>
          </Card>

          {mode === "replay" ? (
            <ReplayBar clock={replay.clock} items={replay.items} startMs={replay.startMs} play={replay.play} pause={replay.pause} seek={replay.seek} setSpeed={replay.setSpeed} />
          ) : null}

          <div className="tw-stagger grid grid-cols-2 gap-3 lg:grid-cols-4">
            <ColorTile color="pink" label="Bugs caught" icon={<Bug />} bump={bugs.length} sub={bugs.length ? Object.entries(sevCounts).map(([k, v]) => `${v} ${k}`).join(" · ") : "none confirmed yet"}>{bugs.length}</ColorTile>
            <ColorTile color="violet" label="Team" icon={<Users />} bump={busy} sub={`${busy} busy of ${testers}`}>{testers}</ColorTile>
            <ColorTile color="yellow" label={budget ? `Spent of ${money(budget)}` : "Spent"} icon={<Coins />} sub={<><CountUp value={tokens} format={(n) => compact(Math.round(n))} /> tokens</>}>
              <CountUp value={cost} format={(n) => money(n)} />
              <BudgetMeter used={cost} budget={budget} className="mt-2 h-1.5 bg-ink/15!" />
            </ColorTile>
            <ColorTile color="blue" label={mode === "replay" ? "Replay time" : "Time"} icon={<Timer />} sub={live ? "and counting" : "start to finish"}>{duration(elapsed)}</ColorTile>
          </div>

          <div className="flex items-center justify-between gap-3 pt-1">
            <h2 className="font-display text-[18px] font-semibold">{view === "cards" ? "The team" : "The office"}</h2>
            <Segmented ariaLabel="How to show the team" size="sm" value={view} onChange={setView}
              options={[{ id: "cards", label: "Cards", icon: <LayoutGrid className="size-3.5" /> }, { id: "office", label: "Office", icon: <Warehouse className="size-3.5" /> }]} />
          </div>

          <div className={cn("relative", view === "office" && "overflow-hidden rounded-[22px] border border-border")} style={view === "office" ? { background: "var(--floor)" } : undefined}>
            {view === "cards" ? <AgentCards team={team} selected={selected} onSelect={setSelected} live={live} /> : (
              <QAFloor model={model} version={version} runId={id} budgetUsd={budget} selectedAgent={selected}
                onSelectAgent={setSelected} onSelectFinding={(fid) => router.push(`/runs/${id}/bugs/${fid}`)} className="h-auto w-full" />
            )}
            {mode === "live" ? (
              <div className={cn("flex items-center gap-1.5 rounded-full border border-border bg-card/85 px-2.5 py-1 text-[11.5px] font-medium backdrop-blur", view === "office" ? "absolute bottom-3 right-3" : "mt-3 w-fit")}>
                {connected ? <><Radio className="size-3.5 text-fail" /> Live</> : summary.status === "running" ? <><WifiOff className="size-3.5 text-review" /> Reconnecting</> : <>Run ended</>}
              </div>
            ) : null}
            {verdict ? (
              <div className="absolute inset-0 z-40 grid place-items-center rounded-[22px] bg-background/65 p-6 backdrop-blur-[4px]">
                <div className="w-full max-w-xl">
                  <VerdictReveal replayKey={verdict} verdict={verdict}
                    detail={`${model.compiled?.confirmed ?? bugs.length} confirmed bug${(model.compiled?.confirmed ?? bugs.length) === 1 ? "" : "s"}, ${findings.length} findings in all, ${money(cost)} spent.`} />
                  <div className="mt-3 flex justify-end gap-2">
                    <Button variant="secondary" onClick={() => setVerdict(null)}>Back to the team</Button>
                    {summary.hasReport || detail?.report.html ? <Button asChild><Link href={`/runs/${id}/report`}>Open the report <ArrowRight className="size-4" /></Link></Button> : null}
                  </div>
                </div>
              </div>
            ) : null}
          </div>


          <Card className="@container p-4">
            <SpringTabs value={tab} onChange={setTab} tabs={[
              { id: "overview", label: "Overview" },
              { id: "team", label: "Team", count: Math.max(0, team.length - 1) },
              { id: "coverage", label: "Coverage" },
              { id: "cost", label: "Cost" },
              ...(detail?.crowd ? [{ id: "crowd", label: "Crowd", count: detail.crowd.users.length }] : []),
            ]} />
            <div className="mt-4">
              <TabPanel id="overview" value={tab}><Overview model={model} sevCounts={sevCounts} cost={cost} budget={budget} /></TabPanel>
              <TabPanel id="team" value={tab}><TeamTree team={team} selected={selected} onSelect={setSelected} /></TabPanel>
              <TabPanel id="coverage" value={tab}>
                {detail?.coverage ? <CoverageMatrix coverage={detail.coverage} /> : (
                  <p className="py-6 text-center text-[13px] text-muted-foreground">{live ? "Coverage fills in as agents report what they tested." : "This run did not write a coverage matrix."}</p>
                )}
              </TabPanel>
              <TabPanel id="cost" value={tab}><CostPanel model={model} detail={detail} cost={cost} budget={budget} tokens={tokens} onSelect={setSelected} /></TabPanel>
              {detail?.crowd ? <TabPanel id="crowd" value={tab}><CrowdPanel crowd={detail.crowd} runId={id} /></TabPanel> : null}
            </div>
          </Card>
        </div>

        {/* ---------- right: board, activity, ask ---------- */}
        <Card className="flex h-[560px] min-h-[480px] flex-col p-3 xl:sticky xl:top-[124px] xl:h-[calc(100vh-140px)]">
          <SpringTabs value={side} onChange={setSide} size="sm" className="self-start" tabs={[
            { id: "board", label: "Board", count: findings.filter((f) => !f.duplicateOf).length },
            { id: "activity", label: "Activity" },
            { id: "ask", label: "Ask the Reporter" },
          ]} />
          {side === "activity" ? (
            <div className="mt-2 flex gap-1">
              {(["all", "findings", "shots", "lead"] as FeedFilter[]).map((f) => (
                <button key={f} type="button" onClick={() => setFeedFilter(f)}
                  className={cn("rounded-full px-2.5 py-0.5 text-[12px] transition-colors", feedFilter === f ? "bg-pill text-pill-foreground" : "text-muted-foreground hover:text-foreground")}>
                  {{ all: "All", findings: "Findings", shots: "Screens", lead: "Lead" }[f]}
                </button>
              ))}
            </div>
          ) : null}
          <div className="mt-2 min-h-0 flex-1 overflow-y-auto pr-1">
            {side === "board" ? <FindingsList findings={findings} runId={id} notABug={notABug} /> : null}
            {side === "activity" ? <ActivityFeed model={model} runId={id} startMs={startMs} filter={feedFilter} onShot={setShot} /> : null}
            {side === "ask" ? <ReporterChat runId={id} /> : null}
          </div>
        </Card>
      </div>

      <AgentDialog agent={selectedAgent} model={model} runId={id} onClose={() => setSelected(undefined)} onShot={setShot} />
      <ImageLightbox url={shot} onClose={() => setShot(null)} />
    </Page>
  );
}

function Overview({ model, sevCounts, cost, budget }: { model: RunModel; sevCounts: Record<string, number>; cost: number; budget: number | null }) {
  const team = model.team.filter((a) => a.id !== "lead");
  const findings = model.findings.filter((f) => !f.duplicateOf);
  const byType = (t: string) => findings.filter((f) => f.type === t).length;
  const done = team.filter((a) => a.activity === "done").length;
  const busy = team.filter((a) => ACTIVITY[a.activity].busy).length;
  const models = model.models ?? {};
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 @2xl:grid-cols-4">
        <StatTile label="Test plan" value={model.plan ? `${model.plan.features} features` : "Planning"} sub={model.plan ? `${model.plan.criticalFlows} critical flows` : "The Lead is reading the brief"} />
        <StatTile label="Findings" value={`${byType("bug")} bugs`} sub={`${byType("needs_review")} to review · ${byType("observation")} notes`} />
        <StatTile label="Team" value={`${team.length} agents`} sub={`${busy} busy · ${done} done`} />
        <StatTile label="Spend" value={money(cost)} sub={budget ? `of ${money(budget)} budget` : "no budget set"}>
          <BudgetMeter used={cost} budget={budget} className="mt-2" />
        </StatTile>
      </div>
      <div className="grid grid-cols-1 gap-4 @xl:grid-cols-2">
        <div>
          <h3 className="mb-2 text-[13px] font-semibold">Confirmed bugs by severity</h3>
          {Object.keys(sevCounts).length ? <SeverityBars counts={sevCounts} /> : <p className="text-[13px] text-muted-foreground">No confirmed bugs yet. Testers file findings; reviewers confirm them.</p>}
        </div>
        <div>
          <h3 className="mb-2 text-[13px] font-semibold">Models on this run</h3>
          <dl className="grid grid-cols-[96px_minmax(0,1fr)] gap-y-1.5 text-[13px]">
            {(["lead", "strong", "cheap", "reviewer"] as const).map((k) => models[k] ? (
              <React.Fragment key={k}>
                <dt className="capitalize text-muted-foreground">{k === "strong" ? "Strong tier" : k === "cheap" ? "Cheap tier" : k}</dt>
                <dd className="truncate font-mono text-[12.5px]">{models[k].provider}:{models[k].model}</dd>
              </React.Fragment>
            ) : null)}
          </dl>
        </div>
      </div>
    </div>
  );
}

function CostPanel({ model, detail, cost, budget, tokens, onSelect }: { model: RunModel; detail?: RunDetail; cost: number; budget: number | null; tokens: number; onSelect: (id: string) => void }) {
  const calls = new Map((detail?.cost?.agents ?? []).map((a) => [a.agentId, a.calls]));
  const rows = model.team.filter((a) => a.costUsd > 0).sort((a, b) => b.costUsd - a.costUsd);
  const totalCalls = [...calls.values()].reduce((n, c) => n + c, 0);
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 @2xl:grid-cols-4">
        <StatTile label="Spent" value={money(cost, 3)} />
        <StatTile label="Budget used" value={budget ? `${Math.round((cost / budget) * 100)}%` : "No cap"} sub={budget ? `cap ${money(budget)}` : undefined}>
          <BudgetMeter used={cost} budget={budget} className="mt-2" />
        </StatTile>
        <StatTile label="Tokens" value={tokens.toLocaleString()} />
        <StatTile label="Model calls" value={totalCalls ? totalCalls.toLocaleString() : "-"} sub={detail?.cost ? undefined : "shown when the run is saved"} />
      </div>
      <div>
        <h3 className="mb-1 text-[13px] font-semibold">Cost by agent</h3>
        <p className="mb-2 text-[12px] text-muted-foreground">Most expensive first. Strong-tier agents (Lead, Recon, Reviewers) cost the most per step.</p>
        {rows.length ? (
          <MeterList ariaLabel="Cost by agent" format={(n) => money(n, 3)} labelWidth={150} onSelect={onSelect}
            rows={rows.map((a) => ({
              key: a.id, name: `${deskName(a.id, a.type)} (${roleOf(a.type).label})`, label: deskName(a.id, a.type), value: a.costUsd, swatch: roleOf(a.type).color,
              detail: [`${a.tokens.toLocaleString()} tokens`, ...(calls.get(a.id) ? [`${calls.get(a.id)} model calls`] : []), ...(a.model ? [a.model] : [])],
            }))} />
        ) : <p className="text-[13px] text-muted-foreground">No spend yet.</p>}
      </div>
    </div>
  );
}

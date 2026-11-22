"use client";
// Two panels for what v0.2 added: the challenge round a bug went through (Bug Detail), and the
// user crowd (the run's Crowd tab). Both show what Tripwire counted, never a model's own tally.
import * as React from "react";
import { Check, ShieldQuestion, Swords, Users, X } from "lucide-react";
import type { ChallengeRound, CrowdOutcome, CrowdView } from "@/lib/types";
import { cn, fileUrl } from "@/lib/utils";
import { Badge, Callout, Card, SubHead } from "@/components/ui/primitives";
import { ProgressLine } from "@/components/motion/progress-line";
import { agentName } from "@/components/screens/report";

const LEVEL_TONE = { FATAL: "critical", MAJOR: "high", MINOR: "low" } as const;
const STATE_COPY: Record<string, { label: string; tone: "pass" | "fail" | "review" | "notrun" }> = {
  rebutted: { label: "Beaten", tone: "pass" },
  conceded: { label: "Conceded", tone: "review" },
  standing: { label: "Stood", tone: "fail" },
  open: { label: "Not answered", tone: "notrun" },
};

/** What one bug went through in the challenge round. */
export function ChallengePanel({ round, owed, runId }: { round?: ChallengeRound; owed?: boolean; runId: string }) {
  if (!round && !owed) return null;
  if (!round) {
    return (
      <Card className="p-5">
        <SubHead><span className="inline-flex items-center gap-1.5"><ShieldQuestion className="size-4 text-review" /> Challenge round</span></SubHead>
        <Callout tone="warn" title="Not challenged yet">A serious bug only counts as confirmed once it survives a Skeptic. This one never got its round (the run stopped or the budget ran out), so it is not counted.</Callout>
      </Card>
    );
  }
  const judged = round.phase === "judged";
  return (
    <Card className="p-5">
      <SubHead right={judged && round.score !== null ? `${round.score} of 100` : undefined}>
        <span className="inline-flex items-center gap-1.5"><Swords className="size-4 text-primary" /> Challenge round</span>
      </SubHead>
      <div className="mb-3 flex flex-wrap items-center gap-2 text-[13px]">
        {judged ? (
          round.survived
            ? <Badge tone="pass"><Check className="size-3" /> Survived</Badge>
            : <Badge tone="fail"><X className="size-3" /> Did not survive</Badge>
        ) : <Badge tone="review">{round.phase === "defended" ? "Waiting for the judge" : "Waiting for the Defender"}</Badge>}
        {round.judgedBy ? <span className="text-muted-foreground">judged by {agentName(round.judgedBy)}</span> : null}
      </div>
      {round.reason ? <p className="mb-3 text-[13.5px]">{round.reason}</p> : null}
      {round.attacks.length ? (
        <ol className="space-y-2.5">
          {round.attacks.map((a) => {
            const st = STATE_COPY[a.state] ?? STATE_COPY.open;
            return (
              <li key={a.n} className="rounded-[12px] border border-border p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={LEVEL_TONE[a.level]}>{a.level}</Badge>
                  <span className="min-w-0 flex-1 text-[13.5px] font-medium">{a.title}</span>
                  <Badge tone={st.tone}>{st.label}</Badge>
                </div>
                <p className="mt-1.5 text-[13px] text-muted-foreground">{a.problem}</p>
                {a.answer ? (
                  <p className="mt-2 border-l-2 border-border pl-3 text-[13px]">
                    <span className="text-muted-foreground">{a.answeredBy ? `${agentName(a.answeredBy)}: ` : "Answer: "}</span>{a.answer}
                    {a.evidence?.length ? <span className="ml-1.5 inline-flex flex-wrap gap-1.5 align-middle">{a.evidence.map((e, i) => <a key={e} href={fileUrl(runId, e)} target="_blank" rel="noreferrer" className="text-accent-text underline-offset-2 hover:underline">evidence {i + 1}</a>)}</span> : null}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="text-[13px] text-muted-foreground">The Skeptic checked it and found nothing to attack{round.noAttacks ? `: ${round.noAttacks}` : "."}</p>
      )}
      <p className="mt-3 text-[12px] text-muted-foreground">A Skeptic attacks, a Defender answers with fresh evidence, a Reviewer re-runs the bug and scores it. Tripwire&apos;s rules decide from the scores, so nobody gets to just say &quot;confirmed&quot;.</p>
    </Card>
  );
}

const OUTCOME: Record<CrowdOutcome, { label: string; tone: "pass" | "fail" | "review" | "notrun" | "blocked" }> = {
  reached: { label: "Reached the goal", tone: "pass" },
  gave_up: { label: "Gave up", tone: "fail" },
  stuck: { label: "Got stuck", tone: "review" },
  out_of_budget: { label: "Ran out of budget", tone: "notrun" },
  stopped: { label: "Stopped", tone: "notrun" },
  error: { label: "Error", tone: "blocked" },
};

/** The user crowd: what Tripwire counted, then each user. */
export function CrowdPanel({ crowd, runId, className }: { crowd: CrowdView; runId: string; className?: string }) {
  const n = crowd.users.length;
  const c = crowd.comparison;
  return (
    <div className={cn("space-y-5", className)}>
      <div>
        <p className="flex flex-wrap items-baseline gap-x-2 text-[13.5px]">
          <Users className="size-4 self-center text-primary" />
          <span className="font-display text-[26px] font-semibold tabular">{crowd.counts.reached} of {n}</span>
          <span className="text-muted-foreground">simulated users reached the goal: <span className="text-foreground">{crowd.goal.name}</span></span>
        </p>
        <p className="mt-1 text-[12.5px] text-muted-foreground">Seed <span className="font-mono">{String(crowd.seed)}</span>. Each user is a different persona on the real product. A crowd this size is a signal, not a statistic.</p>
      </div>
      {c ? (
        <Callout tone={c.delta < 0 ? "warn" : "info"} title={`Before and after: ${c.base.reached} of ${c.base.users} on base, ${c.head.reached} of ${c.head.users} on head (${c.delta > 0 ? "+" : ""}${c.delta})`}>
          {c.lost.length ? <>Made it before, not now: {c.lost.join(", ")}. </> : null}{c.gained.length ? <>Make it now, did not before: {c.gained.join(", ")}. </> : null}{c.warning}
        </Callout>
      ) : null}
      {crowd.funnel.length ? (
        <div>
          <SubHead>Funnel</SubHead>
          <ul className="space-y-2.5">
            {crowd.funnel.map((f) => (
              <li key={f.milestone}>
                <div className="mb-1 flex justify-between text-[13px]"><span>{f.milestone}</span><span className="tabular text-muted-foreground">{f.reached} of {n}</span></div>
                <ProgressLine value={n ? f.reached / n : 0} tone={f.reached === n ? "pass" : "amber"} spark={false} label={`${f.milestone}: ${f.reached} of ${n}`} />
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[12px] text-muted-foreground">Each step is checked by Tripwire against the page, not taken from what a user says.</p>
        </div>
      ) : <p className="text-[12.5px] text-muted-foreground">This goal has no milestones, so &quot;reached&quot; is each user&apos;s own claim. Add them under crowd.goals in tripwire.config.ts to have Tripwire check.</p>}
      {crowd.stuckAt.length ? (
        <div>
          <SubHead>Where users stopped</SubHead>
          <ul className="divide-y divide-border">
            {crowd.stuckAt.map((s) => (
              <li key={s.where} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-[13px]">
                <span className="font-mono">{s.where}</span>
                <Badge tone={s.users.length >= 3 ? "fail" : "review"}>{s.users.length} user{s.users.length === 1 ? "" : "s"}</Badge>
                <span className="text-muted-foreground">{s.users.join(", ")}</span>
                <span className="ml-auto flex gap-2">{s.evidence.slice(0, 4).map((e, i) => <a key={e} href={fileUrl(runId, e)} target="_blank" rel="noreferrer" className="text-accent-text underline-offset-2 hover:underline">shot {i + 1}</a>)}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <div>
        <SubHead>Every user</SubHead>
        <ul className="divide-y divide-border">
          {crowd.users.map((u) => {
            const o = OUTCOME[u.outcome];
            return (
              <li key={u.id} className="grid gap-x-3 gap-y-1 py-2.5 text-[13px] sm:grid-cols-[72px_minmax(0,190px)_150px_minmax(0,1fr)]">
                <span className="font-mono text-muted-foreground">{u.id}</span>
                <span><span className="block font-medium">{u.persona}</span><span className="block text-[12px] text-muted-foreground">{u.device}</span></span>
                <span><Badge tone={o.tone}>{o.label}</Badge><span className="mt-0.5 block text-[12px] text-muted-foreground">{u.steps} of {u.patience} steps · <span className="font-mono">{u.where}</span></span></span>
                <span className="text-muted-foreground">
                  {u.outcome === "stuck" && u.verified === false && u.said ? <span className="text-review">Said done, the page disagreed. </span> : null}
                  {u.said ? <>&ldquo;{u.said}&rdquo;</> : "Said nothing."}
                </span>
              </li>
            );
          })}
        </ul>
        <p className="mt-2 text-[12px] text-muted-foreground">The quotes are each user&apos;s own words: opinion, not evidence.</p>
      </div>
    </div>
  );
}

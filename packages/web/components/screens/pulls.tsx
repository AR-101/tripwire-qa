"use client";
// Pull Requests: branch and PR runs with their verdicts, the PR comment Tripwire wrote (read it
// or copy it), and how to put Tripwire on every pull request with the GitHub Action.
import * as React from "react";
import Link from "next/link";
import { Check, Copy, FileDiff, FileText, GitBranch, GitPullRequest, MessageSquareText, Radar, ShieldCheck, Target } from "lucide-react";
import type { RunSummary } from "@/lib/types";
import { api, useApi } from "@/lib/api";
import { ago, cn, runTitle } from "@/lib/utils";
import { Page, PageHeader } from "@/components/shell/app-shell";
import { Button } from "@/components/ui/button";
import { Badge, Callout, Card, Empty, Skeleton, SubHead } from "@/components/ui/primitives";
import { StatusPill, VerdictBadge } from "@/components/ui/status";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/overlay";
import { Markdown } from "@/components/ui/markdown";
import { useToast } from "@/components/motion/toast";
import { roleOf } from "@/components/floor/roles";

const STEPS = [
  { icon: <FileDiff />, title: "Read the diff", body: "Change Impact maps every changed file to the pages, flows and APIs it could break. A CSS-only change skips the model and goes straight to the browsers." },
  { icon: <Target />, title: "Test what moved", body: "Only the planned agents go in. Every bug gets checked again on the base branch, so old bugs never sink a new change." },
  { icon: <MessageSquareText />, title: "Verdict on the PR", body: "One comment, updated in place, with the new bugs and where to look for each. The check run can hold the merge." },
];

const VERDICTS = [
  { v: "PASS", say: "No new bugs. Ship it." },
  { v: "WARN", say: "Only Medium or Low new bugs. Mergeable, eyes open." },
  { v: "FAIL", say: "A new High or Critical bug. The check holds the merge." },
  { v: "INCOMPLETE", say: "The run could not finish, so Tripwire will not vouch for it." },
];

const PLANNER: Record<string, string> = { code: "the diff rules", "change-impact": "Change Impact", fallback: "the fallback rule" };

/** GitHub renders HTML in comments; the dashboard renderer does not, so the preview flattens it. */
const forPreview = (md: string) => md
  .replace(/<!--[\s\S]*?-->/g, "")
  .replace(/<details>\s*<summary>([\s\S]*?)<\/summary>/g, "#### $1")
  .replace(/<\/details>/g, "")
  .replace(/<\/?sub>/g, "")
  .replace(/<br\s*\/?>/g, "\n")
  .replace(/\\\|/g, "∣")
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

function useCopy() {
  const toast = useToast();
  const [done, setDone] = React.useState(false);
  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setDone(true);
      setTimeout(() => setDone(false), 1600);
      toast({ title: `${what} copied`, tone: "success" });
    } catch {
      toast({ title: "The clipboard said no", body: "Select the text and copy it by hand.", tone: "error" });
    }
  };
  return { copy, done };
}

function CommentDialog({ run }: { run: RunSummary }) {
  const [open, setOpen] = React.useState(false);
  const [md, setMd] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const { copy, done } = useCopy();
  React.useEffect(() => {
    if (!open || md) return;
    api<{ markdown: string }>(`/api/runs/${run.id}/pr/comment`).then((r) => setMd(r.markdown), (e: Error) => setError(e.message));
  }, [open, md, run.id]);
  const posted = run.pr?.posted;
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button size="sm" variant="secondary"><MessageSquareText /> PR comment</Button></DialogTrigger>
      <DialogContent wide title="The PR comment"
        description={posted ? `Posted to GitHub ${ago(posted.at)}, and updated in place on every new push.` : "Not posted anywhere yet. Copy it into the PR, or add the GitHub Action and Tripwire posts it for you."}>
        {error ? <Callout tone="error" title="Could not load the comment">{error}</Callout> : md ? (
          <>
            <div className="rounded-[14px] border border-border bg-background p-5"><Markdown text={forPreview(md)} runId={run.id} compact /></div>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <p className="text-[12.5px] text-muted-foreground">Copies the Markdown GitHub expects, hidden marker included, so a later run updates this comment instead of adding another.</p>
              <Button onClick={() => void copy(md, "Comment")}>{done ? <Check /> : <Copy />} {done ? "Copied" : "Copy Markdown"}</Button>
            </div>
          </>
        ) : <Skeleton className="h-[320px] rounded-[14px]" />}
      </DialogContent>
    </Dialog>
  );
}

function Stat({ label, value, sub, tone }: { label: string; value: React.ReactNode; sub?: React.ReactNode; tone?: "fail" | "muted" }) {
  return (
    <div className="rounded-[12px] border border-border bg-secondary/30 px-3.5 py-2.5">
      <div className="text-[11.5px] text-muted-foreground">{label}</div>
      <div className={cn("mt-0.5 font-display text-[18px] font-semibold tabular", tone === "fail" && "text-fail", tone === "muted" && "text-muted-foreground")}>{value}</div>
      {sub ? <div className="truncate text-[11.5px] text-muted-foreground">{sub}</div> : null}
    </div>
  );
}

function PrCard({ run }: { run: RunSummary }) {
  const pr = run.pr;
  const running = run.status === "running";
  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            {running ? <StatusPill status="running" /> : <VerdictBadge verdict={run.verdict} />}
            <Badge tone="neutral">{pr?.number ? `PR #${pr.number}` : "Branch run"}</Badge>
            {run.mode === "claude-code" ? <Badge tone="neutral">Claude Code</Badge> : null}
            {pr?.posted ? <Badge tone="signal"><Check className="size-3" /> Posted</Badge> : null}
            <span className="text-[12px] text-muted-foreground">{ago(run.startedAt)}</span>
          </div>
          <h3 className="mt-2 truncate font-display text-[15.5px] font-semibold">{pr?.title || runTitle(run.id)}</h3>
          {pr ? (
            <p className="mt-1 flex flex-wrap items-center gap-1.5 font-mono text-[12.5px] text-muted-foreground">
              <GitBranch className="size-3.5" /><span className="text-foreground">{pr.head}</span><span className="font-sans">into</span><span>{pr.base}</span>
              {pr.headSha ? <span className="opacity-70">· {pr.headSha.slice(0, 7)}</span> : null}
            </p>
          ) : null}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {pr?.hasComment ? <CommentDialog run={run} /> : null}
          {run.hasReport ? <Button asChild size="sm" variant="secondary"><Link href={`/runs/${run.id}/report`}><FileText /> Report</Link></Button> : null}
          <Button asChild size="sm" variant={running ? "default" : "ghost"}><Link href={`/runs/${run.id}`}><Radar /> {running ? "Watch" : "Floor"}</Link></Button>
        </div>
      </div>
      {pr ? (
        <>
          <div className="mt-4 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label="New bugs" value={pr.newBugs} tone={pr.newBugs ? "fail" : undefined} sub={pr.newBugs ? "count against this change" : running ? "so far" : "nothing new broke"} />
            <Stat label={`Already on ${pr.base}`} value={pr.alreadyOnBase} tone="muted" sub="listed, not counted" />
            <Stat label="Changed" value={pr.files ?? "-"} sub={pr.files != null ? `files · +${pr.additions ?? 0} / -${pr.deletions ?? 0}` : "reading the diff"} />
            <Stat label="Risk" value={pr.risk ?? "-"} sub={pr.planSource ? `planned by ${PLANNER[pr.planSource] ?? pr.planSource}` : "plan on the way"} />
          </div>
          {pr.planned.length ? (
            <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[12px] text-muted-foreground">
              <span>Ran</span>
              {pr.planned.map((t) => (
                <span key={t} className="inline-flex items-center gap-1.5 rounded-full border border-border px-2.5 py-0.5 text-foreground">
                  <span className="size-1.5 rounded-full" style={{ background: roleOf(t).color }} />{roleOf(t).label}
                </span>
              ))}
              <span>plus the Reviewer</span>
            </div>
          ) : null}
        </>
      ) : null}
    </Card>
  );
}

function GitHubSetup() {
  const { data } = useApi<{ path: string; yaml: string | null }>("/api/github/workflow");
  const { copy, done } = useCopy();
  return (
    <Card id="github" className="scroll-mt-6 p-5">
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]">
        <div>
          <SubHead><span className="inline-flex items-center gap-1.5"><GitPullRequest className="size-4" /> Every PR, on autopilot</span></SubHead>
          <p className="text-[13px] text-muted-foreground">The GitHub Action runs the same team on GitHub&apos;s machines for every push to a pull request, then posts the comment and the check run.</p>
          <ol className="mt-4 space-y-3 text-[13px]">
            {[
              <>Put the PR build URLs in <span className="font-mono text-[12.5px]">targets</span> in <span className="font-mono text-[12.5px]">tripwire.config.ts</span>: local builds on <span className="font-mono text-[12.5px]">local.prPorts</span>, or a preview pattern like <span className="font-mono text-[12.5px]">https://*-team.vercel.app</span>.</>,
              <>Add your provider key (and test accounts) as repository secrets. Never real users.</>,
              <>Copy the workflow to <span className="font-mono text-[12.5px]">.github/workflows/tripwire.yml</span>. Next push, the verdict shows up on the PR.</>,
            ].map((s, i) => (
              <li key={i} className="flex gap-3">
                <span className="grid size-6 shrink-0 place-items-center rounded-full border border-border bg-secondary font-mono text-[11.5px]">{i + 1}</span>
                <span className="pt-0.5 leading-relaxed">{s}</span>
              </li>
            ))}
          </ol>
          <div className="mt-4 flex items-start gap-2 rounded-[12px] border border-border bg-secondary/40 p-3 text-[12.5px] text-muted-foreground">
            <ShieldCheck className="mt-0.5 size-4 shrink-0 text-pass" />
            <span>It runs on <span className="font-mono">pull_request</span>, never <span className="font-mono">pull_request_target</span>, so code from a fork never sees your secrets. Screenshots and videos ride in the job&apos;s report artifact; the comment links to it.</span>
          </div>
        </div>
        <div className="min-w-0">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="font-mono text-[12px] text-muted-foreground">{data?.path ?? "examples/github/tripwire.yml"}</span>
            <Button size="sm" variant="secondary" disabled={!data?.yaml} onClick={() => data?.yaml && void copy(data.yaml, "Workflow")}>{done ? <Check /> : <Copy />} {done ? "Copied" : "Copy"}</Button>
          </div>
          {data ? (
            data.yaml ? <pre className="max-h-[360px] overflow-auto rounded-[12px] border border-border bg-secondary/50 p-3.5 font-mono text-[11.5px] leading-relaxed">{data.yaml}</pre>
              : <Callout tone="warn" title="Workflow example missing">examples/github/tripwire.yml is not in this folder.</Callout>
          ) : <Skeleton className="h-[360px] rounded-[12px]" />}
        </div>
      </div>
    </Card>
  );
}

export function PullsScreen() {
  const { data, error, loading } = useApi<RunSummary[]>("/api/pulls", { refreshMs: 5000 });
  const runs = data ?? [];
  return (
    <Page wide>
      <PageHeader title="Pull requests"
        description="Point Tripwire at a branch or a PR and it tests what changed, then hands the PR a verdict before anyone hits merge."
        actions={
          <>
            <Button asChild variant="secondary"><a href="#github"><GitPullRequest /> Connect GitHub</a></Button>
            <Button asChild><Link href="/runs/new?kind=pr"><GitBranch /> Test a branch</Link></Button>
          </>
        } />

      <div className="grid gap-3 md:grid-cols-3">
        {STEPS.map((s, i) => (
          <Card key={s.title} className="p-5">
            <div className="mb-3 flex items-center gap-2.5">
              <span className="grid size-8 place-items-center rounded-[10px] border border-border bg-secondary text-primary [&_svg]:size-4">{s.icon}</span>
              <span className="font-mono text-[11.5px] text-muted-foreground">Step {i + 1}</span>
            </div>
            <h3 className="font-display text-[15px] font-semibold">{s.title}</h3>
            <p className="mt-1 text-[13px] leading-relaxed text-muted-foreground">{s.body}</p>
          </Card>
        ))}
      </div>
      <div className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {VERDICTS.map((v) => (
          <div key={v.v} className="flex items-center gap-2.5 rounded-[12px] border border-border px-3 py-2 text-[12.5px] text-muted-foreground">
            <VerdictBadge verdict={v.v} /><span>{v.say}</span>
          </div>
        ))}
      </div>

      <section className="mt-8">
        <SubHead right={runs.length ? `${runs.length} run${runs.length === 1 ? "" : "s"}` : undefined}>PR runs</SubHead>
        {error ? <Callout tone="error" title="Could not load PR runs" className="mb-3">{error}</Callout> : null}
        {loading && !data ? <Skeleton className="h-[200px] rounded-[14px]" /> : runs.length ? (
          <div className="space-y-3">{runs.map((r) => <PrCard key={r.id} run={r} />)}</div>
        ) : (
          <Empty icon={<GitPullRequest />} title="No PR runs yet"
            action={<Button asChild variant="secondary"><Link href="/runs/new?kind=pr"><GitBranch /> Test a branch</Link></Button>}>
            Pick two branches on New Run, run <span className="font-mono">tripwire pr</span> in a terminal, or ask Claude Code. Runs from the GitHub Action stay on GitHub, in the job&apos;s report artifact.
          </Empty>
        )}
      </section>

      <section className="mt-8"><GitHubSetup /></section>
    </Page>
  );
}

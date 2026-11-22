"use client";
// Projects (home) and one project's page: targets, flows, accounts, settings and its runs.
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Bug, Coins, FileCode2, FolderPlus, Gavel, History, Lightbulb, Globe, KeyRound, Pencil, Play, Route, Settings2, Trash2 } from "lucide-react";
import type { Project, RunSummary } from "@/lib/types";
import { api, useApi } from "@/lib/api";
import { ago, money, runTitle } from "@/lib/utils";
import { Page, PageHeader } from "@/components/shell/app-shell";
import { DataNotice } from "@/components/shell/data-notice";
import { GettingStarted, useGuide } from "@/components/shell/getting-started";
import { Button } from "@/components/ui/button";
import { Badge, Callout, Card, Empty, Skeleton, SubHead } from "@/components/ui/primitives";
import { SpringButton } from "@/components/motion/spring-button";
import { useToast } from "@/components/motion/toast";
import { ColorTile } from "@/components/run/agent-cards";
import { RunState, RunsTable, SeverityLine } from "@/components/run/runs-table";

export const envTone = (env: string) => (env === "production" ? "fail" : env === "preview" ? "signal" : "neutral") as "fail" | "signal" | "neutral";

export function SourceBadge({ source }: { source: Project["source"] }) {
  return source === "config"
    ? <Badge tone="neutral"><FileCode2 className="size-3" /> tripwire.config.ts</Badge>
    : <Badge tone="neutral">Added here</Badge>;
}

function ProjectCard({ p }: { p: Project }) {
  const last = p.lastRun ?? null;
  return (
    <Card className="group relative flex flex-col overflow-hidden p-5 transition-[border-color,transform] duration-300 hover:-translate-y-1.5 hover:border-input">
      {/* the taut line: tightens across the top on hover */}
      <span aria-hidden className="absolute inset-x-5 top-0 h-px origin-left scale-x-[0.18] bg-gradient-to-r from-primary to-primary/0 transition-transform duration-500 ease-out group-hover:scale-x-100" />
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="truncate font-display text-[17px] font-semibold">
            <Link href={`/projects/${p.id}`} className="after:absolute after:inset-0 after:content-['']">{p.name}</Link>
          </h2>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <SourceBadge source={p.source} />
            <Badge tone={envTone(p.environment)}>{p.environment}</Badge>
          </div>
        </div>
        <Button asChild size="sm" className="relative z-10 shrink-0"><Link href={`/runs/new?project=${p.id}`}><Play className="fill-current" /> Run</Link></Button>
      </div>
      <ul className="mt-4 space-y-1.5 text-[13px] text-muted-foreground">
        <li className="flex items-center gap-2"><Globe className="size-3.5 shrink-0" /><span className="truncate font-mono text-[12.5px] text-foreground/85">{p.targets.map((t) => t.url.replace(/^https?:\/\//, "")).join(", ")}</span></li>
        <li className="flex items-center gap-2"><Route className="size-3.5 shrink-0" />{p.criticalFlows.length ? `${p.criticalFlows.length} critical flows: ${p.criticalFlows.slice(0, 3).join(", ")}${p.criticalFlows.length > 3 ? "..." : ""}` : "No critical flows yet"}</li>
        <li className="flex items-center gap-2"><KeyRound className="size-3.5 shrink-0" />{p.testAccounts.length ? `${p.testAccounts.length} test account${p.testAccounts.length === 1 ? "" : "s"}` : "No test accounts"}</li>
      </ul>
      <div className="mt-4 flex items-end justify-between gap-3 border-t border-border pt-3.5">
        {last ? (
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-[12.5px] text-muted-foreground">Last run {ago(last.startedAt)} <RunState run={last} /></div>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 text-[13px]">
              <span className="font-semibold">{last.findings.bugs} bugs</span>
              <SeverityLine severity={last.severity} />
            </div>
          </div>
        ) : <div className="text-[13px] text-muted-foreground">No runs yet. The team is waiting by the door.</div>}
        <div className="shrink-0 text-right text-[12px] text-muted-foreground">{typeof p.runs === "number" ? `${p.runs} run${p.runs === 1 ? "" : "s"}` : null}</div>
      </div>
    </Card>
  );
}

export function ProjectsScreen() {
  const { data, error, loading } = useApi<Project[]>("/api/projects");
  const [guide, setGuide] = useGuide();
  return (
    <Page>
      <PageHeader title="Projects" description="Everything your QA team tests. Pick one to start a run, or add a new site."
        actions={<>
          <Button variant="secondary" onClick={() => setGuide(guide === "open" ? "closed" : "open")}><Lightbulb /> How it works</Button>
          <Button asChild><Link href="/projects/new"><FolderPlus /> Add a project</Link></Button>
        </>} />
      <GettingStarted pref={guide} onClose={() => setGuide("closed")} className="mb-6" />
      <DataNotice compact className="mb-6" />
      {error ? <Callout tone="error" title="Could not load projects" className="mb-4">{error}</Callout> : null}
      {loading && !data ? (
        <div className="grid gap-4 lg:grid-cols-2"><Skeleton className="h-[220px] rounded-[22px]" /><Skeleton className="h-[220px] rounded-[22px]" /></div>
      ) : data?.length ? (
        <div className="tw-stagger grid gap-4 lg:grid-cols-2">{data.map((p) => <ProjectCard key={p.id} p={p} />)}</div>
      ) : (
        <Empty icon={<FolderPlus />} title="No projects yet" action={<Button asChild><Link href="/projects/new">Add your first project</Link></Button>}>
          Add a site you own (or have permission to test), or describe it in tripwire.config.ts and it shows up here on its own.
        </Empty>
      )}
    </Page>
  );
}

// ---------- one project ----------

type ProjectWithRuns = Project & { runs: RunSummary[] };

export function ProjectScreen({ id }: { id: string }) {
  const router = useRouter();
  const toast = useToast();
  const { data: p, error, loading } = useApi<ProjectWithRuns>(`/api/projects/${id}`);
  const [deleting, setDeleting] = React.useState(false);

  if (error && !p) {
    return <Page><Empty title="That project is not here" action={<Button asChild variant="secondary"><Link href="/">Back to projects</Link></Button>}>{error}</Empty></Page>;
  }
  if (loading || !p) return <Page><Skeleton className="mb-6 h-20 w-1/2" /><Skeleton className="h-[320px] rounded-[22px]" /></Page>;

  const runs = Array.isArray(p.runs) ? p.runs : [];
  const spent = runs.reduce((n, r) => n + (r.costUsd ?? 0), 0);
  const last = runs[0];
  const remove = async () => {
    setDeleting(true);
    try {
      await api(`/api/projects/${id}`, { method: "DELETE" });
      toast({ title: "Project removed", body: `${p.name} is gone. Its run folders stay in tripwire-runs/.`, tone: "info" });
      router.push("/");
    } catch (e) {
      setDeleting(false);
      toast({ title: "Could not remove it", body: (e as Error).message, tone: "error" });
    }
  };

  return (
    <Page>
      <PageHeader back={<Link href="/" className="hover:text-foreground">Projects</Link>} title={p.name}
        description={<span className="inline-flex flex-wrap items-center gap-1.5"><SourceBadge source={p.source} /><Badge tone={envTone(p.environment)}>{p.environment}</Badge>{p.noticeAcceptedAt ? <span className="text-[12.5px]">Data notice accepted {ago(p.noticeAcceptedAt)}</span> : null}</span>}
        actions={
          <>
            {p.source === "dashboard" ? (
              <>
                <SpringButton variant="danger" size="sm" disabled={deleting} onClick={() => void remove()} confirm={<><Trash2 /> Press again to remove</>}><Trash2 /> Remove</SpringButton>
                <Button asChild variant="secondary" size="sm"><Link href={`/projects/${id}/edit`}><Pencil /> Edit</Link></Button>
              </>
            ) : null}
            <Button asChild><Link href={`/runs/new?project=${id}`}><Play className="fill-current" /> Start a run</Link></Button>
          </>
        } />

      {p.source === "config" ? (
        <Callout tone="info" icon={<FileCode2 />} className="mb-5" title="This project comes from tripwire.config.ts">
          Edit that file to change targets, accounts or flows. The dashboard picks up changes on its own; passwords never leave the server.
        </Callout>
      ) : null}

      <div className="tw-stagger mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <ColorTile color="violet" label="Runs" icon={<History />} sub={last ? `last one ${ago(last.startedAt)}` : "none yet"}>{runs.length}</ColorTile>
        <ColorTile small color="lime" label="Last verdict" icon={<Gavel />} sub={last ? runTitle(last.id) : undefined}>{last?.verdict ?? "-"}</ColorTile>
        <ColorTile color="pink" label="Bugs in the last run" icon={<Bug />} sub={last ? `${Object.entries(last.severity ?? {}).filter(([, v]) => v).map(([k, v]) => `${v} ${k}`).join(" · ") || "none"}` : undefined}>{last ? last.findings.bugs : "-"}</ColorTile>
        <ColorTile color="yellow" label="Spent on this project" icon={<Coins />} sub={p.budgetUsd ? `default cap ${money(p.budgetUsd)} a run` : "no default cap"}>{money(spent)}</ColorTile>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="p-5">
          <SubHead>Targets</SubHead>
          <p className="mb-3 text-[12.5px] text-muted-foreground">Agents may only visit these. Anything else is blocked in code.</p>
          <ul className="space-y-2">
            {p.targets.map((t) => (
              <li key={t.url} className="flex items-center justify-between gap-2 rounded-[10px] border border-border px-3 py-2">
                <span className="truncate font-mono text-[12.5px]">{t.url}</span>
                <Badge tone={envTone(t.env)}>{t.env}</Badge>
              </li>
            ))}
          </ul>
        </Card>
        <Card className="p-5">
          <SubHead right={`${p.criticalFlows.length}`}>Critical flows</SubHead>
          {p.criticalFlows.length ? (
            <ol className="list-decimal space-y-1 pl-5 text-[13px] marker:text-muted-foreground">{p.criticalFlows.map((f) => <li key={f}>{f}</li>)}</ol>
          ) : <p className="text-[13px] text-muted-foreground">None yet. The Lead will guess from the site, but naming them sharpens the plan.</p>}
        </Card>
        <Card className="p-5">
          <SubHead right={`${p.testAccounts.length}`}>Test accounts</SubHead>
          {p.testAccounts.length ? (
            <ul className="space-y-2 text-[13px]">
              {p.testAccounts.map((a) => (
                <li key={a.email} className="flex items-center justify-between gap-2">
                  <span className="truncate">{a.role}</span>
                  <span className="truncate font-mono text-[12px] text-muted-foreground">{a.email}</span>
                </li>
              ))}
            </ul>
          ) : <p className="text-[13px] text-muted-foreground">None. Agents will test as a visitor and may sign up with throwaway details.</p>}
          <p className="mt-3 flex items-center gap-1.5 text-[12px] text-muted-foreground"><KeyRound className="size-3.5" /> Passwords are stored encrypted and never shown.</p>
        </Card>
      </div>

      <Card className="mt-4 p-5">
        <SubHead><span className="inline-flex items-center gap-1.5"><Settings2 className="size-4" /> Run settings</span></SubHead>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-[13px] lg:grid-cols-4">
          <div><dt className="text-muted-foreground">Default budget</dt><dd className="font-medium">{p.budgetUsd ? `${money(p.budgetUsd)} a run` : "From Settings"}</dd></div>
          <div><dt className="text-muted-foreground">Rate limit</dt><dd className="font-medium">{p.rateLimitPerSecond ? `${p.rateLimitPerSecond} requests a second` : "From Settings"}</dd></div>
          <div><dt className="text-muted-foreground">Repository</dt><dd className="truncate font-mono text-[12.5px]">{p.repoUrl ?? "Not linked"}</dd></div>
          <div><dt className="text-muted-foreground">Requirements</dt><dd className="font-medium">{p.hasRequirements ? "Uploaded" : "None"}</dd></div>
        </dl>
      </Card>

      <div className="mt-8">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-display text-[17px] font-semibold">Runs</h2>
          {runs.length ? <Link href="/runs" className="inline-flex items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground">All runs <ArrowRight className="size-3.5" /></Link> : null}
        </div>
        {runs.length ? <RunsTable runs={runs} showProject={false} /> : (
          <Empty title="No runs yet" action={<Button asChild><Link href={`/runs/new?project=${id}`}><Play className="fill-current" /> Start the first run</Link></Button>}>
            The first run maps the site, writes a test plan and sends the team in.
          </Empty>
        )}
      </div>
    </Page>
  );
}


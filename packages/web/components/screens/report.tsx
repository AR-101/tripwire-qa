"use client";
// Run Report: the verdict, severity chart, coverage matrix and a filterable bug list, plus
// the Reporter's full write-up. Download the PDF or the developer handoff pack from here;
// File tickets sends every confirmed bug to Jira or an MCP tracker, never twice.
import * as React from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import { useReducedMotion } from "@/lib/reduced-motion";
import { ArrowLeft, ChevronDown, ClipboardCopy, ExternalLink, FileDown, Film, Images, Loader2, Package, Search, SendHorizontal } from "lucide-react";
import type { Clip, MergedFinding, RunDetail, TicketLinkView } from "@/lib/types";
import { api, useApi } from "@/lib/api";
import { cn, duration, fileUrl, isImage, money, runTitle } from "@/lib/utils";
import { Page, PageHeader } from "@/components/shell/app-shell";
import { Button } from "@/components/ui/button";
import { Badge, Callout, Card, Checkbox, Empty, Input, Skeleton, SubHead } from "@/components/ui/primitives";
import { SeverityBadge, TypeBadge } from "@/components/ui/status";
import { Dialog, DialogContent, Tip } from "@/components/ui/overlay";
import { SpringButton } from "@/components/motion/spring-button";
import { useToast } from "@/components/motion/toast";
import { download, megabytes } from "@/lib/download";
import { Markdown, section } from "@/components/ui/markdown";
import { SpringTabs } from "@/components/motion/spring-tabs";
import { VerdictReveal } from "@/components/motion/stamps";
import { MeterList, SeverityBars, type MeterRow } from "@/components/charts/meter-list";
import { ColorTile } from "@/components/run/agent-cards";
import { Bug, Coins, ListChecks, Timer } from "lucide-react";
import { CoverageMatrix, coverageStatus } from "@/components/run/coverage";
import { kindLabel } from "@/components/run/runs-table";
import { TicketChip, TicketDialog } from "@/components/run/ticket-dialog";

const SEV_RANK: Record<string, number> = { Critical: 0, High: 1, Medium: 2, Low: 3 };
const SEVS = ["Critical", "High", "Medium", "Low"] as const;
type Tab = "bug" | "needs_review" | "observation" | "not_a_bug" | "all";

export const sortFindings = (a: MergedFinding, b: MergedFinding) =>
  (SEV_RANK[a.severity ?? ""] ?? 9) - (SEV_RANK[b.severity ?? ""] ?? 9) || a.id.localeCompare(b.id);

export function firstShot(f: MergedFinding) {
  return f.evidence?.find((e) => isImage(e.path))?.path;
}

export const agentName = (id: string) => id.replace(/-(\d+)$/, " $1").replace(/^./, (c) => c.toUpperCase());

function FindingRow({ f, runId, notABug, dupes, clip, tickets }: { f: MergedFinding; runId: string; notABug: boolean; dupes: number; clip?: Clip; tickets?: TicketLinkView[] }) {
  const shot = firstShot(f);
  const shots = f.evidence?.filter((e) => isImage(e.path)).length ?? 0;
  return (
    <li>
      <Link href={`/runs/${runId}/bugs/${f.id}`}
        className={cn("group flex items-start gap-3.5 rounded-[12px] border border-border p-3 transition-colors hover:border-input hover:bg-accent/40", notABug && "opacity-60")}>
        <div className="relative h-[60px] w-[92px] shrink-0 overflow-hidden rounded-[8px] border border-border bg-secondary">
          {shot ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={fileUrl(runId, shot)} alt="" loading="lazy" className="size-full object-cover object-top transition-transform duration-300 group-hover:scale-105" />
          ) : <div className="grid size-full place-items-center text-[11px] text-muted-foreground">no screenshot</div>}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono text-[12.5px] font-semibold">{f.id}</span>
            {f.type === "bug" ? <SeverityBadge severity={f.severity} /> : <TypeBadge type={f.type} />}
            {f.priority ? <Badge tone="neutral">{f.priority}</Badge> : null}
            {notABug ? <Badge tone="notrun">Marked not a bug</Badge> : null}
            {f.duplicateOf ? <Badge tone="neutral">Duplicate of {f.duplicateOf}</Badge> : null}
            {dupes ? <Badge tone="neutral">+{dupes} duplicate{dupes === 1 ? "" : "s"}</Badge> : null}
            {/* The whole row is a link, so the key is a plain chip here; Bug Detail links it. */}
            {tickets?.map((t) => <TicketChip key={`${t.system}${t.key}`} t={{ ...t, url: null }} />)}
          </div>
          <div className={cn("mt-1 text-[13.5px] font-medium leading-snug text-foreground", notABug && "line-through decoration-muted-foreground/60")}>{f.title}</div>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 text-[12px] text-muted-foreground">
            {f.page ? <span className="font-mono text-[11.5px]">{f.page}</span> : null}
            <span>found by {(f.agents ?? [f.agent]).map(agentName).join(", ")}</span>
            {f.reviewedBy ? <span>· checked by {agentName(f.reviewedBy)}</span> : null}
            {shots ? <span className="inline-flex items-center gap-1">· <Images className="size-3" /> {shots}</span> : null}
            {clip ? <span className="inline-flex items-center gap-1">· <Film className="size-3" /> {Math.round(clip.seconds)} s clip</span> : null}
          </div>
        </div>
      </Link>
    </li>
  );
}

/** Download PDF and the developer handoff pack. Both are built fresh on the server, so they take a few seconds. */
function ReportDownloads({ id, running, bugs, clips }: { id: string; running: boolean; bugs: number; clips: number }) {
  const toast = useToast();
  const [busy, setBusy] = React.useState<"pdf" | "pack" | null>(null);
  const [packOpen, setPackOpen] = React.useState(false);
  const [traces, setTraces] = React.useState(true);
  const get = async (what: "pdf" | "pack") => {
    setBusy(what);
    try {
      const r = await download(what === "pdf" ? `/api/runs/${id}/report.pdf` : `/api/runs/${id}/handoff.zip?traces=${traces ? 1 : 0}`);
      setPackOpen(false);
      toast(what === "pdf"
        ? { title: "PDF is in your downloads", body: `${r.name} (${megabytes(r.bytes)}). Its links open the run's files while this dashboard is running.`, tone: "success" }
        : { title: "Handoff pack is in your downloads", body: `${r.name} (${megabytes(r.bytes)}). Unzip it and start with report.pdf.`, tone: "success" });
    } catch (e) {
      toast({ title: what === "pdf" ? "Could not make the PDF" : "Could not make the pack", body: (e as Error).message, tone: "error" });
    } finally { setBusy(null); }
  };
  // The bugs as one message for an AI coding tool. Fetched on click, so the page stays light.
  const copyFix = async () => {
    try {
      const r = await api<{ bugs: number; prompt: string }>(`/api/runs/${id}/fix-prompt`);
      await navigator.clipboard.writeText(r.prompt);
      toast({ title: `Fix prompt copied (${r.bugs} bug${r.bugs === 1 ? "" : "s"})`, body: "Paste it into Claude Code, Cursor or any AI coding tool that has your project open.", tone: "success" });
    } catch (e) {
      toast({ title: "Could not copy the fix prompt", body: (e as Error).message, tone: "error" });
    }
  };
  if (running) {
    return (
      <Tip content="The report builds itself when the run finishes. Downloads open up then.">
        <span><Button variant="secondary" disabled aria-disabled><FileDown /> Download PDF</Button></span>
      </Tip>
    );
  }
  return (
    <>
      <SpringButton variant="secondary" burst disabled={busy !== null} onClick={() => void get("pdf")} aria-busy={busy === "pdf"}>
        {busy === "pdf" ? <Loader2 className="animate-spin" /> : <FileDown />} {busy === "pdf" ? "Printing the PDF" : "Download PDF"}
      </SpringButton>
      <Button variant="secondary" disabled={busy !== null} onClick={() => setPackOpen(true)}><Package /> Handoff pack</Button>
      {bugs ? (
        <Tip content="Every confirmed bug with its steps and what to change, as one message for your AI coding tool.">
          <Button variant="secondary" onClick={() => void copyFix()}><ClipboardCopy /> Copy fix prompt</Button>
        </Tip>
      ) : null}
      <Dialog open={packOpen} onOpenChange={(o) => { if (busy !== "pack") setPackOpen(o); }}>
        <DialogContent title="Hand it to a developer" description="One zip with everything needed to start fixing, and nothing they don't.">
          <ul className="space-y-1.5 text-[13.5px]">
            <li><b className="font-semibold">report.pdf</b> and <b className="font-semibold">report.html</b>: the full report, links open the files in the zip</li>
            <li><b className="font-semibold">bugs/</b>: one Markdown file per confirmed bug ({bugs}), each with a Fix guide</li>
            <li><b className="font-semibold">evidence/clips/</b>: {clips ? `${clips} short clip${clips === 1 ? "" : "s"}, cut down to the reproduction` : "bug clips, when the run recorded video"}</li>
            <li><b className="font-semibold">evidence/</b>: the screenshots, logs and session videos the bugs point at</li>
          </ul>
          <p className="mt-3 text-[12.5px] text-muted-foreground">Agent logs stay behind in the run folder.</p>
          <div className="mt-4 rounded-[12px] border border-border bg-secondary/40 p-3.5">
            <Checkbox checked={traces} onChange={setTraces} label="Include Playwright traces"
              description="Traces replay every click and request, which is gold for debugging. They also record the test-account logins typed during the run, so only share the pack with people who may see those accounts." />
          </div>
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="ghost" disabled={busy === "pack"} onClick={() => setPackOpen(false)}>Not now</Button>
            <SpringButton burst disabled={busy !== null} onClick={() => void get("pack")} aria-busy={busy === "pack"}>
              {busy === "pack" ? <Loader2 className="animate-spin" /> : <Package />} {busy === "pack" ? "Packing" : "Download the pack"}
            </SpringButton>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function ReportScreen({ id }: { id: string }) {
  const reduce = useReducedMotion();
  const { data: d, error, loading, reload } = useApi<RunDetail>(`/api/runs/${id}`);
  const { data: md } = useApi<{ text: string }>(d?.report.md ? `/api/runs/${id}/text/report.md` : null);
  const [tab, setTab] = React.useState<Tab>("bug");
  const [sev, setSev] = React.useState<string[]>([]);
  const [q, setQ] = React.useState("");
  const [dups, setDups] = React.useState(false);
  const [full, setFull] = React.useState(false);

  if (error && !d) return <Page><Empty title="No report for that run" action={<Button asChild variant="secondary"><Link href="/runs">Back to runs</Link></Button>}>{error}</Empty></Page>;
  if (loading || !d) return <Page wide><Skeleton className="mb-6 h-16 w-1/2" /><Skeleton className="mb-4 h-[180px] rounded-[22px]" /><Skeleton className="h-[420px] rounded-[22px]" /></Page>;

  const s = d.summary;
  const clipOf = new Map((d.clips ?? []).map((c) => [c.findingId, c]));
  const notABug = new Set(d.feedback.filter((f) => f.verdict === "not_a_bug").map((f) => f.findingId));
  const dupCount = new Map<string, number>();
  for (const f of d.board) if (f.duplicateOf) dupCount.set(f.duplicateOf, (dupCount.get(f.duplicateOf) ?? 0) + 1);
  const originals = d.board.filter((f) => !f.duplicateOf);
  const counts: Record<Tab, number> = {
    bug: originals.filter((f) => f.type === "bug" && !notABug.has(f.id)).length,
    needs_review: originals.filter((f) => f.type === "needs_review" && !notABug.has(f.id)).length,
    observation: originals.filter((f) => f.type === "observation" && !notABug.has(f.id)).length,
    not_a_bug: d.board.filter((f) => notABug.has(f.id)).length,
    all: d.board.length,
  };
  const needle = q.trim().toLowerCase();
  const shown = d.board
    .filter((f) => (tab === "all" ? true : tab === "not_a_bug" ? notABug.has(f.id) : f.type === tab && !notABug.has(f.id)))
    .filter((f) => dups || tab === "all" || !f.duplicateOf)
    .filter((f) => !sev.length || (f.severity && sev.includes(f.severity)))
    .filter((f) => !needle || `${f.id} ${f.title} ${f.page ?? ""} ${f.agent}`.toLowerCase().includes(needle))
    .sort(sortFindings);
  const verdictReason = md ? section(md.text, "Verdict reason") : null;
  const took = s.startedAt && s.endedAt ? duration(Date.parse(s.endedAt) - Date.parse(s.startedAt)) : "-";
  const cov = d.coverage;
  const covCounts = cov ? cov.rows.reduce((m, r) => { for (const c of cov.columns) m[coverageStatus(r.cells[c])]++; return m; }, { passed: 0, failed: 0, blocked: 0, review: 0, notrun: 0 } as Record<string, number>) : null;
  const covTotal = covCounts ? Object.values(covCounts).reduce((a, b) => a + b, 0) : 0;
  // Where it broke: confirmed bugs by page, biggest first; past six pages the rest fold into one row.
  const byPage = new Map<string, MergedFinding[]>();
  for (const f of originals) if (f.type === "bug" && !notABug.has(f.id)) byPage.set(f.page || "No page noted", [...(byPage.get(f.page || "No page noted") ?? []), f]);
  const areas = [...byPage.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
  const rest = areas.slice(6);
  const areaRows: MeterRow[] = [
    ...areas.slice(0, 6).map(([page, list]) => ({
      key: page, name: page, value: list.length, label: <span className="font-mono text-[12px]">{page}</span>,
      detail: [list.map((f) => f.id).join(", "), `Worst: ${[...list].sort(sortFindings)[0]?.severity ?? "-"}`],
    })),
    ...(rest.length ? [{ key: "__rest", name: "Other pages", label: `${rest.length} other pages`, value: rest.reduce((n, [, l]) => n + l.length, 0) }] : []),
  ];

  return (
    <Page wide>
      <PageHeader back={<Link href={`/runs/${id}`} className="inline-flex items-center gap-1 hover:text-foreground"><ArrowLeft className="size-3.5" /> Back to the run</Link>}
        title={`${s.project} report`}
        description={<>{kindLabel(s)} · {runTitle(id)}{s.target ? <> · <span className="font-mono text-[13px]">{s.target}</span></> : null}</>}
        actions={
          <>
            {d.report.html ? <Button asChild variant="secondary"><a href={fileUrl(id, "report.html")} target="_blank" rel="noreferrer"><ExternalLink /> HTML report</a></Button> : null}
            <ReportDownloads id={id} running={s.status === "running"} bugs={s.findings.bugs} clips={d.clips?.length ?? 0} />
            {s.status === "running" ? (
              <Tip content="Tickets go out once the run finishes and every bug is confirmed.">
                <span><Button variant="secondary" disabled aria-disabled><SendHorizontal /> File tickets</Button></span>
              </Tip>
            ) : (
              <TicketDialog runId={id} onDone={() => void reload()} trigger={<Button variant="secondary" disabled={!s.findings.bugs}><SendHorizontal /> File tickets</Button>} disabled={!s.findings.bugs} />
            )}
          </>
        } />

      <div className="grid items-stretch gap-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <Card className="flex flex-col justify-center p-5">
          <VerdictReveal verdict={s.verdict ?? "Incomplete"} detail={verdictReason ? <Markdown text={verdictReason} compact /> : s.status === "stopped" ? "This run was stopped before the team finished." : undefined} />
        </Card>
        <div className="grid grid-cols-2 gap-3">
          <ColorTile color="pink" label="Confirmed bugs" icon={<Bug />} sub={`${s.findings.needsReview} ${s.findings.needsReview === 1 ? "needs" : "need"} review · ${s.findings.observations} ${s.findings.observations === 1 ? "note" : "notes"}`}>{s.findings.bugs}</ColorTile>
          <ColorTile color="yellow" label="Spend" icon={<Coins />} sub={s.budgetUsd ? `of a ${money(s.budgetUsd)} cap` : "no cap set"}>{money(s.costUsd)}</ColorTile>
          <ColorTile color="blue" label="Took" icon={<Timer />} sub={`${s.agents} agents on the team`}>{took}</ColorTile>
          <ColorTile color="mint" label="Checks passed" icon={<ListChecks />} sub={covCounts ? `${covCounts.failed} failed · ${covCounts.notrun} not run` : "no matrix written"}>{covCounts ? <>{covCounts.passed}<span className="text-[20px] text-ink/60">/{covTotal}</span></> : "-"}</ColorTile>
        </div>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card className="p-5">
          <SubHead right={`${s.findings.bugs} confirmed`}>Bugs by severity</SubHead>
          {s.findings.bugs ? <SeverityBars counts={s.severity} /> : <p className="text-[13px] text-muted-foreground">No confirmed bugs. Either the site is in great shape or the team did not get far; the coverage tells you which.</p>}
          <p className="mt-3 text-[12px] text-muted-foreground">Only bugs a Reviewer or the Lead confirmed with evidence count here. Unconfirmed ones wait under Needs review.</p>
        </Card>
        <Card className="p-5">
          <SubHead right={areas.length ? `${areas.length} page${areas.length === 1 ? "" : "s"}` : undefined}>Where it broke</SubHead>
          {areaRows.length ? <MeterList ariaLabel="Confirmed bugs by page" rows={areaRows} labelWidth={150} /> : <p className="text-[13px] text-muted-foreground">No confirmed bugs to pin on a page.</p>}
          <p className="mt-3 text-[12px] text-muted-foreground">Confirmed bugs by the page they showed up on. Duplicates and anything marked not a bug stay out.</p>
        </Card>
      </div>

      <Card className="mt-4 p-5">
        <SubHead right={covCounts ? `${covCounts.passed} of ${covTotal} checks passed` : undefined}>Coverage</SubHead>
        {cov ? <CoverageMatrix coverage={cov} /> : <p className="text-[13px] text-muted-foreground">This run did not write a coverage matrix.</p>}
      </Card>

      <Card className="mt-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <SpringTabs value={tab} onChange={(t) => setTab(t as Tab)} tabs={[
            { id: "bug", label: "Bugs", count: counts.bug },
            { id: "needs_review", label: "Needs review", count: counts.needs_review },
            { id: "observation", label: "Observations", count: counts.observation },
            { id: "not_a_bug", label: "Not a bug", count: counts.not_a_bug },
            { id: "all", label: "Everything", count: counts.all },
          ]} />
          <div className="relative w-[260px]">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search title, page or id" aria-label="Search findings" className="h-9 pl-9" />
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-[12.5px] text-muted-foreground">Severity</span>
          {SEVS.map((v) => {
            const on = sev.includes(v);
            return (
              <button key={v} type="button" aria-pressed={on} onClick={() => setSev(on ? sev.filter((x) => x !== v) : [...sev, v])}
                className={cn("inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[12.5px] transition-colors", on ? "border-input bg-accent text-foreground" : "border-border text-muted-foreground hover:text-foreground")}>
                <span className="size-2 rounded-full" style={{ background: `var(--sev-${v.toLowerCase()})` }} aria-hidden /> {v}
              </button>
            );
          })}
          {sev.length ? <button type="button" onClick={() => setSev([])} className="ml-1 text-[12.5px] text-muted-foreground hover:text-foreground">Clear</button> : null}
          {dupCount.size ? (
            <label className="ml-auto inline-flex cursor-pointer items-center gap-2 text-[12.5px] text-muted-foreground">
              <input type="checkbox" checked={dups} onChange={(e) => setDups(e.target.checked)} className="size-3.5 accent-[var(--primary)]" /> Show duplicates
            </label>
          ) : null}
        </div>
        {shown.length ? (
          <motion.ul layout={!reduce} className="mt-4 grid gap-2 xl:grid-cols-2">
            <AnimatePresence initial={false}>
              {shown.map((f) => (
                <motion.div key={f.id} layout={!reduce} initial={reduce ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.98 }} transition={{ duration: 0.18 }}>
                  <FindingRow f={f} runId={id} notABug={notABug.has(f.id)} dupes={dupCount.get(f.id) ?? 0} clip={clipOf.get(f.id)} tickets={d.tickets?.[f.id]} />
                </motion.div>
              ))}
            </AnimatePresence>
          </motion.ul>
        ) : <p className="py-10 text-center text-[13px] text-muted-foreground">{tab === "not_a_bug" ? "Nothing marked as not a bug. Open a finding to mark one; the team learns from it next run." : "Nothing here with those filters."}</p>}
      </Card>

      {md ? (
        <Card className="mt-4 p-5">
          <SubHead right="report.md">The Reporter&apos;s write-up</SubHead>
          <div className={cn("relative overflow-hidden", !full && "max-h-[420px]")}>
            <Markdown text={md.text} runId={id} />
            {!full ? <div className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-card to-transparent" /> : null}
          </div>
          <Button variant="ghost" size="sm" className="mt-2" onClick={() => setFull((v) => !v)} aria-expanded={full}>
            <ChevronDown className={cn("transition-transform", full && "rotate-180")} /> {full ? "Show less" : "Read it all"}
          </Button>
        </Card>
      ) : s.status !== "running" && !d.report.md ? (
        <Callout tone="info" className="mt-4" title="No write-up for this run">The Reporter writes one when a run finishes. Stopped or interrupted runs may not have one.</Callout>
      ) : null}
    </Page>
  );
}

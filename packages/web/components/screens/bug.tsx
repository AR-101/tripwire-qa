"use client";
// Bug Detail: the full report, screenshots, video, Playwright traces, Mark not a bug (the
// team reads these next run), and Create ticket (Jira or an MCP tracker, never twice).
import * as React from "react";
import Link from "next/link";
import { ArrowLeft, ChevronLeft, ChevronRight, ClipboardCopy, Copy, Crosshair, Download, FileJson, Film, Fingerprint, Lightbulb, ScanSearch, SendHorizontal, ThumbsDown, Undo2 } from "lucide-react";
import type { Clip, MergedFinding, RunDetail } from "@/lib/types";
import { api, useApi } from "@/lib/api";
import { ago, cn, fileUrl, isImage, isVideo } from "@/lib/utils";
import { Page, PageHeader } from "@/components/shell/app-shell";
import { TicketChip, TicketDialog } from "@/components/run/ticket-dialog";
import { Button } from "@/components/ui/button";
import { Badge, Callout, Card, Empty, Field, Skeleton, SubHead, Textarea } from "@/components/ui/primitives";
import { SeverityBadge, TypeBadge } from "@/components/ui/status";
import { Dialog, DialogContent, Tip } from "@/components/ui/overlay";
import { Markdown, section } from "@/components/ui/markdown";
import { SpringButton } from "@/components/motion/spring-button";
import { SpringTabs, TabPanel } from "@/components/motion/spring-tabs";
import { useToast } from "@/components/motion/toast";
import { ImageLightbox } from "@/components/run/panels";
import { ChallengePanel } from "@/components/run/challenge";
import { agentName, sortFindings } from "@/components/screens/report";

type Trace = { path: string; agent: string; at: string };

const FIX_LABELS = ["Where to look", "Why", "Suggested change", "Retest", "Confidence"];
function fixParts(raw: string) {
  // A rendered bug file's section has **labels**, "(confidence: low)" after the place, and an italic source line.
  const hint = raw.replace(/\*\*/g, "").replace(/^_.*_\s*$/gm, "").trim();
  const re = new RegExp(`(${FIX_LABELS.join("|")}):`, "g");
  const marks = [...hint.matchAll(re)];
  if (!marks.length) return null;
  const parts = marks.map((m, i) => ({ label: m[1], text: hint.slice((m.index ?? 0) + m[0].length, marks[i + 1]?.index ?? hint.length).trim().replace(/\.$/, "") }));
  const where = parts.find((p) => p.label === "Where to look");
  const conf = where && /\s*\(confidence:\s*(low|medium|high)\)/i.exec(where.text);
  if (where && conf) {
    where.text = where.text.replace(conf[0], "").trim();
    if (!parts.some((p) => p.label === "Confidence")) parts.splice(parts.indexOf(where) + 1, 0, { label: "Confidence", text: conf[1] });
  }
  return parts;
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** The bug's clip: the agent's session video cut down to the reproduction, with jumps to where the bug shows. */
function ClipCard({ runId, clip }: { runId: string; clip: Clip }) {
  const ref = React.useRef<HTMLVideoElement>(null);
  const jump = (t: number) => {
    const v = ref.current;
    if (!v) return;
    v.currentTime = t;
    void v.play().catch(() => {});
  };
  const last = clip.moments[clip.moments.length - 1];
  const times = [...new Map(clip.moments.map((m) => [clock(m), m])).entries()];
  return (
    <Card className="p-5">
      <SubHead right={`${Math.round(clip.seconds)} s`}><span className="inline-flex items-center gap-1.5"><Film className="size-4" /> Bug clip</span></SubHead>
      <video ref={ref} src={fileUrl(runId, clip.file)} poster={clip.poster ? fileUrl(runId, clip.poster) : undefined} controls preload="metadata" className="w-full rounded-[10px] border border-border bg-black" />
      <p className="mt-2 text-[12.5px] text-muted-foreground">
        Cut from {agentName(clip.agent)}&apos;s session, {clock(clip.from)} to {clock(clip.to)}.{clip.matched ? "" : " The bug times are estimated."}
      </p>
      {times.length ? (
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          <Button size="sm" onClick={() => jump(Math.max(0, last - 1.5))}><Crosshair /> Jump to the bug</Button>
          {times.map(([t, m]) => (
            <Tip key={t} content={`Evidence on screen at ${t}`}><Button size="sm" variant="ghost" className="font-mono" onClick={() => jump(m)}>{t}</Button></Tip>
          ))}
        </div>
      ) : null}
      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[12.5px]">
        <a href={`${fileUrl(runId, clip.source)}#t=${clip.from}`} target="_blank" rel="noreferrer" className="text-accent-text hover:underline">Full session video</a>
        <a href={fileUrl(runId, clip.file)} download={`${clip.findingId}.webm`} className="inline-flex items-center gap-1 text-accent-text hover:underline"><Download className="size-3.5" /> Download clip</a>
      </div>
    </Card>
  );
}

function toMarkdown(f: MergedFinding) {
  const lines = [`## [${f.id}] ${f.title}`, "", `**Severity:** ${f.severity ?? "-"}   **Priority:** ${f.priority ?? "-"}   **Type:** ${f.type}`, `**Page:** ${f.page ?? "-"}`, ""];
  if (f.stepsToReproduce?.length) lines.push("### Steps to reproduce", ...f.stepsToReproduce.map((s, i) => `${i + 1}. ${s}`), "");
  if (f.expected) lines.push("### Expected result", f.expected, "");
  if (f.actual) lines.push("### Actual result", f.actual, "");
  if (f.evidence?.length) lines.push("### Evidence", ...f.evidence.map((e) => `- ${e.kind}: ${e.path}${e.caption ? ` (${e.caption})` : ""}`), "");
  if (f.fixHint) lines.push("### Fix guide", f.fixHint, "");
  return lines.join("\n");
}

function CopyLine({ text, label }: { text: string; label: string }) {
  const toast = useToast();
  return (
    <div className="flex items-center gap-2 rounded-[8px] border border-border bg-secondary/50 py-1 pl-2.5 pr-1">
      <code className="min-w-0 flex-1 truncate font-mono text-[11.5px]" title={text}>{text}</code>
      <Tip content={label}>
        <button type="button" aria-label={label} onClick={() => { void navigator.clipboard?.writeText(text).then(() => toast({ title: "Copied", tone: "success" })); }}
          className="grid size-7 shrink-0 place-items-center rounded-[6px] text-muted-foreground hover:bg-accent hover:text-foreground"><Copy className="size-3.5" /></button>
      </Tip>
    </div>
  );
}

export function BugScreen({ id, fid }: { id: string; fid: string }) {
  const toast = useToast();
  const { data: d, error, loading, reload } = useApi<RunDetail>(`/api/runs/${id}`);
  const f = d?.board.find((x) => x.id === fid);
  const hasFile = !!d?.bugFiles.includes(`${fid}.md`);
  const { data: md } = useApi<{ text: string }>(hasFile ? `/api/runs/${id}/text/bugs/${fid}.md` : null);
  const { data: traces } = useApi<Trace[]>(`/api/runs/${id}/traces`);
  const [shot, setShot] = React.useState<string | null>(null);
  const [asking, setAsking] = React.useState(false);
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [tab, setTab] = React.useState("details");

  if (error && !d) return <Page><Empty title="That run is not here" action={<Button asChild variant="secondary"><Link href="/runs">Back to runs</Link></Button>}>{error}</Empty></Page>;
  if (loading || !d) return <Page wide><Skeleton className="mb-6 h-20 w-2/3" /><Skeleton className="h-[480px] rounded-[16px]" /></Page>;
  if (!f) return <Page><Empty title={`No finding called ${fid}`} action={<Button asChild variant="secondary"><Link href={`/runs/${id}/report`}>Back to the report</Link></Button>}>It may have been merged into another finding.</Empty></Page>;

  const fb = d.feedback.find((x) => x.findingId === fid && x.verdict === "not_a_bug");
  const tickets = d.tickets?.[fid] ?? [];
  // Only confirmed bugs become tickets: not a duplicate, not dismissed, and the run is over.
  const ticketBlock = d.summary.status === "running" ? "Tickets go out once the run finishes."
    : f.type !== "bug" ? "Only confirmed bugs become tickets. This one still needs a Reviewer's say-so."
    : f.duplicateOf ? `This is a duplicate. Ticket ${f.duplicateOf} instead.`
    : fb ? "You marked this as not a bug, so it stays out of the tracker."
    : null;
  const list = d.board.filter((x) => !x.duplicateOf && x.type === f.type).sort(sortFindings);
  const at = list.findIndex((x) => x.id === fid);
  const prev = at > 0 ? list[at - 1] : undefined;
  const next = at >= 0 && at < list.length - 1 ? list[at + 1] : undefined;
  const dupes = d.board.filter((x) => x.duplicateOf === fid);
  const ev = f.evidence ?? [];
  // Sorted by what the file is, not the kind an agent tagged it with (an axe report can arrive tagged "screenshot").
  const shots = ev.filter((e) => isImage(e.path));
  const videos = ev.filter((e) => isVideo(e.path));
  const files = ev.filter((e) => !shots.includes(e) && !videos.includes(e));
  const involved = new Set([...(f.agents ?? [f.agent]), f.reviewedBy].filter(Boolean) as string[]);
  const myTraces = (traces ?? []).filter((t) => involved.has(t.agent));
  // The bug file ends with a rule and a footer; neither belongs in the guide.
  const fixFromFile = md ? section(md.text, "Fix guide")?.replace(/\s*-{3,}\s*$/, "").trimEnd() ?? null : null;
  const parts = (fixFromFile ? fixParts(fixFromFile) : null) ?? (f.fixHint ? fixParts(f.fixHint) : null);
  const clip = d.clips?.find((c) => c.findingId === fid);

  const markNotABug = async () => {
    setBusy(true);
    try {
      await api(`/api/runs/${id}/findings/${fid}/feedback`, { method: "PUT", json: { verdict: "not_a_bug", reason: reason.trim() || undefined } });
      setAsking(false);
      setReason("");
      toast({ title: "Marked not a bug", body: "The team will see this next run and leave it alone.", tone: "success" });
      await reload();
    } catch (e) {
      toast({ title: "Could not save that", body: (e as Error).message, tone: "error" });
    } finally { setBusy(false); }
  };
  const undo = async () => {
    setBusy(true);
    try {
      await api(`/api/runs/${id}/findings/${fid}/feedback`, { method: "DELETE" });
      toast({ title: "Back on the board", body: `${fid} counts as a finding again.`, tone: "info" });
      await reload();
    } catch (e) {
      toast({ title: "Could not undo", body: (e as Error).message, tone: "error" });
    } finally { setBusy(false); }
  };
  const copy = () => { void navigator.clipboard?.writeText(md?.text ?? toMarkdown(f)).then(() => toast({ title: "Copied as Markdown", body: "Paste it into any tracker or chat.", tone: "success" })); };

  return (
    <Page wide>
      <PageHeader back={<Link href={`/runs/${id}/report`} className="inline-flex items-center gap-1 hover:text-foreground"><ArrowLeft className="size-3.5" /> Report</Link>}
        title={f.title}
        description={
          <span className="inline-flex flex-wrap items-center gap-1.5">
            <span className="font-mono text-[13px] font-semibold text-foreground">{f.id}</span>
            <TypeBadge type={f.type} />
            {f.severity ? <SeverityBadge severity={f.severity} /> : null}
            {f.priority ? <Badge tone="neutral">{f.priority}</Badge> : null}
            {f.reproduced ? <Badge tone={f.reproduced === "yes" ? "pass" : f.reproduced === "intermittent" ? "review" : "notrun"}>Reproduced: {f.reproduced}</Badge> : null}
            {fb ? <Badge tone="notrun">Marked not a bug</Badge> : null}
            {f.duplicateOf ? <Badge tone="neutral">Duplicate of <Link href={`/runs/${id}/bugs/${f.duplicateOf}`} className="underline">{f.duplicateOf}</Link></Badge> : null}
            {tickets.map((t) => <TicketChip key={`${t.system}${t.key}`} t={t} />)}
          </span>
        }
        actions={
          <>
            <div className="mr-1 flex items-center">
              <Tip content={prev ? `${prev.id}: ${prev.title}` : "First one"}><span><Button asChild={!!prev} variant="ghost" size="icon" disabled={!prev} aria-label="Previous finding">{prev ? <Link href={`/runs/${id}/bugs/${prev.id}`}><ChevronLeft /></Link> : <ChevronLeft />}</Button></span></Tip>
              <span className="px-1 text-[12.5px] tabular text-muted-foreground">{at + 1} of {list.length}</span>
              <Tip content={next ? `${next.id}: ${next.title}` : "Last one"}><span><Button asChild={!!next} variant="ghost" size="icon" disabled={!next} aria-label="Next finding">{next ? <Link href={`/runs/${id}/bugs/${next.id}`}><ChevronRight /></Link> : <ChevronRight />}</Button></span></Tip>
            </div>
            <Button variant="secondary" onClick={copy}><ClipboardCopy /> Copy as Markdown</Button>
            {fb ? (
              <Button variant="secondary" disabled={busy} onClick={() => void undo()}><Undo2 /> Undo not a bug</Button>
            ) : (
              <Button variant="secondary" onClick={() => setAsking(true)}><ThumbsDown /> Mark not a bug</Button>
            )}
            {ticketBlock ? (
              <Tip content={ticketBlock}>
                <span><Button disabled aria-disabled><SendHorizontal /> Create ticket</Button></span>
              </Tip>
            ) : (
              <TicketDialog runId={id} findingId={f.id} onDone={() => void reload()}
                trigger={<SpringButton><SendHorizontal /> {tickets.length ? "Ticket" : "Create ticket"}</SpringButton>} />
            )}
          </>
        } />

      {fb ? (
        <Callout tone="info" className="mb-4" title={`You marked this as not a bug ${ago(fb.at)}`}>
          {fb.reason ? <>Reason: {fb.reason}. </> : null}The Lead reads this before the next run on this project, so the team will not file it again unless the behavior changes.
        </Callout>
      ) : null}

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_400px]">
        <div className="space-y-4">
          <Card className="p-5">
            <SpringTabs value={tab} onChange={setTab} size="sm" tabs={[{ id: "details", label: "Details" }, ...(md ? [{ id: "report", label: "Bug report" }] : [])]} />
            <div className="mt-4">
              <TabPanel id="details" value={tab}>
                <dl className="mb-4 grid gap-x-6 gap-y-2 text-[13px] sm:grid-cols-2">
                  <div><dt className="text-muted-foreground">Page</dt><dd className="font-mono text-[12.5px]">{f.page ?? "-"}</dd></div>
                  <div><dt className="text-muted-foreground">Element</dt><dd className="truncate font-mono text-[12.5px]" title={f.element}>{f.element ?? "-"}</dd></div>
                  <div><dt className="text-muted-foreground">Found by</dt><dd>{(f.agents ?? [f.agent]).map(agentName).join(", ")} · {ago(f.at)}</dd></div>
                  <div><dt className="text-muted-foreground">Environment</dt><dd>{f.environment ?? "-"}</dd></div>
                </dl>
                {f.stepsToReproduce?.length ? (
                  <>
                    <SubHead>Steps to reproduce</SubHead>
                    <ol className="mb-4 space-y-1.5">
                      {f.stepsToReproduce.map((st, i) => (
                        <li key={i} className="flex gap-3 text-[13.5px]">
                          <span className="grid size-6 shrink-0 place-items-center rounded-full border border-border bg-secondary font-mono text-[11.5px] text-muted-foreground">{i + 1}</span>
                          <span className="pt-0.5">{st}</span>
                        </li>
                      ))}
                    </ol>
                  </>
                ) : null}
                <div className="grid gap-3 md:grid-cols-2">
                  <div className="rounded-[12px] border border-pass/30 bg-pass/5 p-3.5">
                    <div className="mb-1 text-[12px] font-semibold uppercase tracking-[0.08em] text-pass">Expected</div>
                    <p className="text-[13.5px] leading-relaxed">{f.expected ?? "Not written down."}</p>
                  </div>
                  <div className="rounded-[12px] border border-fail/30 bg-fail/5 p-3.5">
                    <div className="mb-1 text-[12px] font-semibold uppercase tracking-[0.08em] text-fail">Actual</div>
                    <p className="text-[13.5px] leading-relaxed">{f.actual ?? "Not written down."}</p>
                  </div>
                </div>
              </TabPanel>
              {md ? <TabPanel id="report" value={tab}><Markdown text={md.text} runId={id} /></TabPanel> : null}
            </div>
          </Card>

          <ChallengePanel round={d.challenge?.rounds[f.id]} owed={d.challenge?.notChallenged.includes(f.id)} runId={id} />

          {fixFromFile || f.fixHint ? (
            <Card className="p-5">
              <SubHead><span className="inline-flex items-center gap-1.5"><Lightbulb className="size-4 text-primary" /> Fix guide</span></SubHead>
              <p className="mb-3 text-[12.5px] text-muted-foreground">A starting point for whoever picks this up. Check it against the code; the confidence says how sure the team is.</p>
              {parts ? (
                <dl className="space-y-2.5 text-[13.5px]">
                  {parts.map((p) => (
                    <div key={p.label} className="grid gap-1 sm:grid-cols-[140px_minmax(0,1fr)]">
                      <dt className="font-medium text-muted-foreground">{p.label}</dt>
                      <dd>{p.label === "Confidence" ? <Badge tone={/high/i.test(p.text) ? "pass" : /medium/i.test(p.text) ? "review" : "notrun"}>{p.text}</Badge> : p.text}</dd>
                    </div>
                  ))}
                </dl>
              ) : fixFromFile ? <Markdown text={fixFromFile} runId={id} /> : <p className="text-[13.5px]">{f.fixHint}</p>}
            </Card>
          ) : null}

          {f.reviewedBy || f.reviewNote ? (
            <Card className="p-5">
              <SubHead><span className="inline-flex items-center gap-1.5"><ScanSearch className="size-4" /> Review</span></SubHead>
              <p className="text-[13.5px] leading-relaxed">{f.reviewNote ?? "Checked, no note left."}</p>
              {f.reviewedBy ? <p className="mt-2 text-[12.5px] text-muted-foreground">Checked by {agentName(f.reviewedBy)}</p> : null}
            </Card>
          ) : null}

          {dupes.length ? (
            <Card className="p-5">
              <SubHead right={dupes.length}>Merged into this one</SubHead>
              <ul className="space-y-1.5 text-[13px]">
                {dupes.map((x) => <li key={x.id}><Link href={`/runs/${id}/bugs/${x.id}`} className="hover:text-accent-text"><span className="font-mono">{x.id}</span> {x.title}</Link> <span className="text-muted-foreground">by {agentName(x.agent)}</span></li>)}
              </ul>
            </Card>
          ) : null}
        </div>

        <div className="space-y-4 xl:sticky xl:top-6">
          {clip ? <ClipCard runId={id} clip={clip} /> : null}
          <Card className="p-5">
            <SubHead right={`${ev.length} item${ev.length === 1 ? "" : "s"}`}>Evidence</SubHead>
            {shots.length ? (
              <div className={cn("grid gap-2", shots.length > 1 && "grid-cols-2")}>
                {shots.map((e) => (
                  <figure key={e.path}>
                    <button type="button" onClick={() => setShot(fileUrl(id, e.path))} className="group block w-full overflow-hidden rounded-[10px] border border-border bg-secondary" aria-label={`Open screenshot: ${e.caption ?? e.path}`}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={fileUrl(id, e.path)} alt={e.caption ?? "Screenshot"} loading="lazy" className="aspect-[16/10] w-full object-cover object-top transition-transform duration-300 group-hover:scale-[1.03]" />
                    </button>
                    {e.caption ? <figcaption className="mt-1 line-clamp-2 text-[11.5px] text-muted-foreground">{e.caption}</figcaption> : null}
                  </figure>
                ))}
              </div>
            ) : <p className="text-[13px] text-muted-foreground">No screenshots on this one.</p>}
            {videos.map((v) => (
              <figure key={v.path} className="mt-3">
                <div className="mb-1 flex items-center gap-1.5 text-[12.5px] font-medium"><Film className="size-3.5" /> Video</div>
                <video src={fileUrl(id, v.path)} controls preload="metadata" className="w-full rounded-[10px] border border-border bg-black" />
                {v.caption ? <figcaption className="mt-1 text-[11.5px] text-muted-foreground">{v.caption}</figcaption> : null}
              </figure>
            ))}
            {files.length ? (
              <ul className="mt-3 space-y-1.5">
                {files.map((e) => (
                  <li key={e.path}>
                    <a href={fileUrl(id, e.path)} target="_blank" rel="noreferrer" className="flex items-center gap-2 rounded-[8px] px-2 py-1.5 text-[12.5px] transition-colors hover:bg-accent">
                      <FileJson className="size-3.5 shrink-0 text-muted-foreground" />
                      <span className="min-w-0 flex-1 truncate">{e.caption ?? e.path.split("/").pop()}</span>
                      <Badge tone="neutral">{e.kind === "screenshot" ? (e.path.split(".").pop() ?? "file").toUpperCase() : e.kind}</Badge>
                    </a>
                  </li>
                ))}
              </ul>
            ) : null}
          </Card>

          <Card className="p-5">
            <SubHead right={myTraces.length || undefined}><span className="inline-flex items-center gap-1.5"><Fingerprint className="size-4" /> Playwright traces</span></SubHead>
            {myTraces.length ? (
              <>
                <p className="mb-2 text-[12.5px] text-muted-foreground">Every click, request and DOM snapshot from the agents on this finding. Open one locally:</p>
                <ul className="space-y-2">
                  {myTraces.slice(0, 6).map((t) => (
                    <li key={t.path} className="space-y-1">
                      <div className="flex items-center justify-between gap-2 text-[12.5px]">
                        <span>{agentName(t.agent)} · {new Date(t.at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</span>
                        <a href={fileUrl(id, t.path)} className="inline-flex items-center gap-1 text-accent-text hover:underline"><Download className="size-3.5" /> Download</a>
                      </div>
                      <CopyLine text={`npx playwright show-trace tripwire-runs/${id}/${t.path}`} label="Copy the command" />
                    </li>
                  ))}
                </ul>
                {myTraces.length > 6 ? <p className="mt-2 text-[12px] text-muted-foreground">{myTraces.length - 6} more in tripwire-runs/{id}/evidence</p> : null}
              </>
            ) : <p className="text-[13px] text-muted-foreground">No traces from the agents on this finding.</p>}
          </Card>
        </div>
      </div>

      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent title={`Mark ${fid} as not a bug?`} description="It moves off the bug list, and the team reads your reason before the next run so it does not file it again.">
          <Field label="Why not? (optional, but it teaches the team)">
            <Textarea rows={3} maxLength={1000} autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder="This is intended: staff accounts can see every booking." />
          </Field>
          <div className="mt-4 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setAsking(false)}>Keep it</Button>
            <SpringButton disabled={busy} onClick={() => void markNotABug()}><ThumbsDown /> Mark not a bug</SpringButton>
          </div>
        </DialogContent>
      </Dialog>
      <ImageLightbox url={shot} onClose={() => setShot(null)} />
    </Page>
  );
}

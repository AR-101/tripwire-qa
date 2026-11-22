"use client";
// Send bugs to a tracker: pick Jira or an MCP tracker, see a dry run (what gets filed, what is
// already there), then file them one at a time with progress. A second push files nothing new:
// Tripwire finds every bug it filed before by its Tripwire ID.
import * as React from "react";
import Link from "next/link";
import { Check, ExternalLink, Loader2, SendHorizontal, Ticket, TriangleAlert } from "lucide-react";
import type { PushItem, PushResult, RunTickets, TicketLinkView } from "@/lib/types";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge, Callout, Checkbox, Select, Skeleton } from "@/components/ui/primitives";
import { SeverityBadge } from "@/components/ui/status";
import { Dialog, DialogContent } from "@/components/ui/overlay";
import { SpringButton } from "@/components/motion/spring-button";
import { ProgressLine } from "@/components/motion/progress-line";
import { useToast } from "@/components/motion/toast";

const ACTION: Record<PushItem["action"], { label: string; tone: "pass" | "neutral" | "amber" | "fail" | "signal" }> = {
  created: { label: "Filed", tone: "pass" },
  linked: { label: "Found on the tracker", tone: "signal" },
  exists: { label: "Already filed", tone: "neutral" },
  "would-create": { label: "Will be filed", tone: "amber" },
  failed: { label: "Failed", tone: "fail" },
};

/** A ticket key as a chip: a link when the tracker gave a URL. */
export function TicketChip({ t, className }: { t: TicketLinkView; className?: string }) {
  const body = <><Ticket className="size-3" /> {t.key}</>;
  const cls = cn("inline-flex items-center gap-1 rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 font-mono text-[11.5px] font-medium text-foreground", className);
  return t.url
    ? <a href={t.url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} className={cn(cls, "hover:border-primary")} title={`Open ${t.key} (${t.system})`}>{body}<ExternalLink className="size-3 opacity-70" /></a>
    : <span className={cls} title={t.system}>{body}</span>;
}

function Row({ item, busy }: { item: PushItem; busy?: boolean }) {
  const a = ACTION[item.action];
  return (
    <li className="flex items-start gap-3 py-2.5">
      <span className="mt-0.5 w-[52px] shrink-0 font-mono text-[12px] font-semibold">{item.findingId}</span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <SeverityBadge severity={item.severity} />
          {busy ? <Badge tone="amber"><Loader2 className="size-3 animate-spin" /> Filing</Badge> : <Badge tone={a.tone}>{a.label}</Badge>}
          {item.key ? <TicketChip t={{ system: "", key: item.key, url: item.url ?? null }} /> : null}
        </div>
        <div className="mt-1 truncate text-[13px]">{item.title}</div>
        {item.attached.length ? <div className="mt-0.5 text-[12px] text-muted-foreground">Attached {item.attached.join(", ")}</div> : null}
        {[...item.notes, ...item.skippedFiles.map((s) => `Not attached ${s.path.replace(/^evidence\//, "")}: ${s.reason}`)].map((n) => (
          <div key={n} className="mt-0.5 text-[12px] text-muted-foreground">{n}</div>
        ))}
        {item.error ? <div className="mt-0.5 text-[12px] text-fail" role="alert">{item.error}</div> : null}
      </div>
    </li>
  );
}

type Phase = "pick" | "preview" | "pushing" | "done";

export function TicketDialog({ runId, findingId, trigger, onDone, disabled }: {
  runId: string; findingId?: string; trigger: React.ReactNode; onDone?: () => void; disabled?: boolean;
}) {
  const toast = useToast();
  const [open, setOpen] = React.useState(false);
  const [info, setInfo] = React.useState<RunTickets | null>(null);
  const [err, setErr] = React.useState<string | null>(null);
  const [to, setTo] = React.useState("");
  const [onlyNew, setOnlyNew] = React.useState(false);
  const [traces, setTraces] = React.useState(false);
  const [phase, setPhase] = React.useState<Phase>("pick");
  const [items, setItems] = React.useState<PushItem[]>([]);
  const [current, setCurrent] = React.useState<string | null>(null);
  const [done, setDone] = React.useState(0);

  const load = React.useCallback(async () => {
    setErr(null);
    try {
      const r = await api<RunTickets>(`/api/runs/${runId}/tickets`);
      setInfo(r);
      setTo((t) => t || (r.targets.find((x) => x.ready) ?? r.targets[0])?.to || "");
      setOnlyNew(r.pr);
    } catch (e) { setErr((e as Error).message); }
  }, [runId]);
  React.useEffect(() => {
    if (!open) return;
    setPhase("pick"); setItems([]); setDone(0); setCurrent(null);
    void load();
  }, [open, load]);

  const target = info?.targets.find((t) => t.to === to);
  const scope = findingId ? [findingId] : undefined;
  const body = (action: "preview" | "push", findings = scope) => ({ action, to, findings, onlyNew: findingId ? false : onlyNew, traces });

  const preview = async () => {
    setErr(null);
    setPhase("preview");
    setItems([]);
    try {
      const r = await api<PushResult>(`/api/runs/${runId}/tickets`, { method: "POST", json: body("preview") });
      setItems(r.items);
    } catch (e) { setErr((e as Error).message); setPhase("pick"); }
  };

  // One bug per request, so the dialog can show real progress and a failure costs one bug, not the batch.
  const push = async () => {
    setErr(null);
    setPhase("pushing");
    setDone(0);
    const queue = items.map((i) => i.findingId);
    const results: PushItem[] = [...items];
    for (let n = 0; n < queue.length; n++) {
      setCurrent(queue[n]);
      try {
        const r = await api<PushResult>(`/api/runs/${runId}/tickets`, { method: "POST", json: body("push", [queue[n]]) });
        const got = r.items[0];
        if (got) results[n] = got;
      } catch (e) {
        results[n] = { ...results[n], action: "failed", error: (e as Error).message };
      }
      setItems([...results]);
      setDone(n + 1);
    }
    setCurrent(null);
    setPhase("done");
    const created = results.filter((i) => i.action === "created").length;
    const failed = results.filter((i) => i.action === "failed").length;
    toast(failed
      ? { title: `${failed} bug${failed === 1 ? "" : "s"} did not make it`, body: "The rest are filed. Push again to retry: nothing gets filed twice.", tone: "error" }
      : { title: created ? `${created} ticket${created === 1 ? "" : "s"} filed` : "Nothing new to file", body: created ? `Over in ${target?.label ?? "the tracker"}, ${target?.attachments ? "with the evidence along for the ride." : "each one pointing at its evidence by path."}` : "Every bug already has its ticket.", tone: created ? "success" : "info" });
    onDone?.();
  };

  const toFile = items.filter((i) => i.action === "would-create").length;
  const already = items.filter((i) => i.action === "exists" || i.action === "linked").length;
  const pending = findingId ? info?.bugs.find((b) => b.findingId === findingId) : undefined;

  return (
    <Dialog open={open} onOpenChange={(o) => { if (phase !== "pushing") setOpen(o); }}>
      <span onClick={() => !disabled && setOpen(true)} className="contents">{trigger}</span>
      <DialogContent wide title={findingId ? `Create a ticket for ${findingId}` : "Send bugs to your tracker"}
        description={findingId ? "One ticket, with the steps, the evidence and the fix guide." : "One ticket per confirmed bug. Duplicates and bugs marked not a bug stay home."}>
        {!info && !err ? <Skeleton className="h-40" /> : null}
        {err ? <Callout tone="error" className="mb-3" title="That did not work">{err}</Callout> : null}
        {info ? (
          <div className="space-y-4">
            {!info.targets.some((t) => t.ready) ? (
              <Callout tone="info" icon={<Ticket />} title="No tracker connected yet">
                Connect Jira (or an MCP tracker) in <Link href="/settings#connections" className="underline underline-offset-2">Settings → Connections</Link>, then come back. Until then, Copy as Markdown works anywhere.
              </Callout>
            ) : null}
            {phase === "pick" || phase === "preview" ? (
              <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
                <label className="block">
                  <span className="mb-1.5 block text-[12.5px] font-medium">Where to</span>
                  <Select value={to} onChange={(e) => { setTo(e.target.value); setPhase("pick"); setItems([]); }} aria-label="Tracker">
                    {info.targets.map((t) => <option key={t.to} value={t.to} disabled={!t.ready}>{t.label}{t.ready ? "" : " (not connected)"}</option>)}
                  </Select>
                </label>
                <Button variant="secondary" disabled={!target?.ready || (phase === "preview" && !items.length && !err)} onClick={() => void preview()}>
                  {phase === "preview" && !items.length ? <Loader2 className="animate-spin" /> : null} Preview
                </Button>
              </div>
            ) : null}
            {target && !target.ready && target.problem ? <p className="text-[12.5px] text-muted-foreground">{target.problem}</p> : null}
            {(phase === "pick" || phase === "preview") && target?.ready ? (
              <div className="space-y-2">
                {info.pr && !findingId ? <Checkbox checked={onlyNew} onChange={(v) => { setOnlyNew(v); setPhase("pick"); setItems([]); }} label="Only bugs this change caused" description="Leaves out bugs the Reviewer also saw on the base branch." /> : null}
                {target.attachments ? <Checkbox checked={traces} onChange={(v) => { setTraces(v); setPhase("pick"); setItems([]); }} label="Attach Playwright traces too"
                  description="Traces record every page, test-account logins included. Only for trackers where everyone may see those." /> : (
                  <p className="text-[12.5px] text-muted-foreground">MCP trackers cannot take uploads, so each ticket lists its screenshots and clip by path.</p>
                )}
              </div>
            ) : null}
            {pending?.tickets.length && phase === "pick" ? (
              <div className="flex flex-wrap items-center gap-1.5 text-[12.5px] text-muted-foreground">Already filed as {pending.tickets.map((t) => <TicketChip key={`${t.system}${t.key}`} t={t} />)}</div>
            ) : null}
            {items.length ? (
              <div>
                {phase === "preview" ? (
                  <p className="text-[13px]"><strong>{toFile}</strong> to file{already ? <>, <strong>{already}</strong> already there (left alone)</> : null}. Nothing is filed until you say so.</p>
                ) : (
                  <div className="space-y-1.5">
                    <div className="flex justify-between text-[12.5px] text-muted-foreground"><span>{phase === "done" ? "Done" : `Filing ${current ?? ""}`}</span><span>{done} of {items.length}</span></div>
                    <ProgressLine value={items.length ? done / items.length : 0} tone={items.some((i) => i.action === "failed") ? "fail" : phase === "done" ? "pass" : "amber"} label="Ticket progress" />
                  </div>
                )}
                <ul className="mt-2 max-h-[46vh] divide-y divide-border overflow-y-auto pr-1" aria-live="polite">
                  {items.map((i) => <Row key={i.findingId} item={i} busy={current === i.findingId} />)}
                </ul>
              </div>
            ) : phase === "preview" && !err ? <Skeleton className="h-24" /> : null}
            {phase === "preview" && items.length && !toFile && !items.some((i) => i.notes.some((n) => /upload/.test(n))) ? (
              <Callout tone="success" icon={<Check />} title="All caught up">Every bug here already has a ticket.{target?.attachments ? " Pushing again only finishes any uploads left over." : " Nothing to do here."}</Callout>
            ) : null}
            {items.some((i) => i.action === "failed") && phase === "done" ? (
              <Callout tone="warn" icon={<TriangleAlert />} title="Some bugs did not make it">Push again: bugs already filed are found by their Tripwire ID and never filed twice.</Callout>
            ) : null}
            <div className="flex justify-end gap-2 pt-1">
              <Button variant="ghost" disabled={phase === "pushing"} onClick={() => setOpen(false)}>{phase === "done" ? "Close" : "Not now"}</Button>
              {phase === "preview" && items.length && (toFile || target?.attachments) ? (
                <SpringButton burst onClick={() => void push()}>
                  <SendHorizontal /> {toFile ? `File ${toFile} ticket${toFile === 1 ? "" : "s"}` : "Finish up"}
                </SpringButton>
              ) : null}
              {phase === "done" && items.some((i) => i.action === "failed") ? <Button variant="secondary" onClick={() => void preview()}>Try again</Button> : null}
            </div>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

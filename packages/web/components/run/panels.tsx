"use client";
// Panels around the QA Floor: findings board, activity feed (with screenshot thumbnails),
// the team tree (Lead on top), agent details, the screenshot lightbox and Reporter chat.
// They read the same RunModel as the floor, so live and replay views stay in step.
import * as React from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle, Brain, Bug, Camera, CheckCircle2, FileText, Flag, Hand, Map as MapIcon, MessageCircle, Pin, Send, ShieldCheck, Sparkles, Square, Wrench, Zap,
} from "lucide-react";
import type { AgentView, FeedItem, FeedKind, RunModel } from "@/lib/run-state";
import type { MergedFinding } from "@/lib/types";
import { api } from "@/lib/api";
import { cn, duration, fileUrl, isImage, money } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge, Empty, Textarea } from "@/components/ui/primitives";
import { Dialog, DialogContent } from "@/components/ui/overlay";
import { SeverityBadge, TypeBadge } from "@/components/ui/status";
import { ACTIVITY, deskName, roleOf } from "@/components/floor/roles";

const SEV_RANK: Record<string, number> = { Critical: 0, High: 1, Medium: 2, Low: 3 };

export function AgentChip({ id, type, className }: { id: string; type?: string; className?: string }) {
  if (id === "run") return <span className={cn("font-medium text-foreground", className)}>Run</span>;
  const t = type ?? (id === "lead" ? "lead" : id.replace(/-\d+$/, ""));
  return (
    <span className={cn("inline-flex items-center gap-1.5 font-medium text-foreground", className)}>
      <span className="size-2 rounded-full" style={{ background: roleOf(t).color }} />
      {deskName(id, t)}
    </span>
  );
}

// ---------- findings ----------

function firstShot(f: MergedFinding) {
  return f.evidence?.find((e) => isImage(e.path))?.path;
}

export function FindingsList({ findings, runId, notABug, className, empty }: { findings: MergedFinding[]; runId: string; notABug?: Set<string>; className?: string; empty?: React.ReactNode }) {
  const live = findings.filter((f) => !f.duplicateOf);
  const groups = [
    { key: "bug", title: "Bugs", items: live.filter((f) => f.type === "bug").sort((a, b) => (SEV_RANK[a.severity ?? ""] ?? 9) - (SEV_RANK[b.severity ?? ""] ?? 9)) },
    { key: "needs_review", title: "Needs review", items: live.filter((f) => f.type === "needs_review") },
    { key: "observation", title: "Observations", items: live.filter((f) => f.type === "observation") },
  ];
  const dups = findings.length - live.length;
  if (!findings.length) return <>{empty ?? <Empty icon={<Pin />} title="Nothing on the board yet">Agents pin what they find here as they go. Bugs only count once a reviewer confirms them.</Empty>}</>;
  return (
    <div className={cn("space-y-4", className)}>
      {groups.map((g) => g.items.length ? (
        <section key={g.key}>
          <h4 className="mb-1.5 flex items-center justify-between px-0.5 text-[11.5px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
            {g.title}<span className="tabular">{g.items.length}</span>
          </h4>
          <ul className="space-y-1.5">
            <AnimatePresence initial={false}>
              {g.items.map((f) => {
                const shot = firstShot(f);
                const dismissed = notABug?.has(f.id);
                return (
                  <motion.li key={f.id} layout initial={{ opacity: 0, x: 18 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }} transition={{ type: "spring", stiffness: 420, damping: 32 }}>
                    <Link href={`/runs/${runId}/bugs/${f.id}`} className={cn("flex gap-3 rounded-[12px] border border-border bg-card px-3 py-2.5 transition-colors hover:border-input hover:bg-accent/40", dismissed && "opacity-55")}>
                      {shot ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={fileUrl(runId, shot)} alt="" loading="lazy" className="mt-0.5 h-10 w-14 shrink-0 rounded-[6px] border border-border object-cover object-top" />
                      ) : (
                        <span className="mt-0.5 grid h-10 w-14 shrink-0 place-items-center rounded-[6px] border border-dashed border-border text-muted-foreground"><Bug className="size-4" /></span>
                      )}
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-[12px] font-semibold">{f.id}</span>
                          {f.type === "bug" ? <SeverityBadge severity={f.severity} /> : <TypeBadge type={f.type} />}
                          {dismissed ? <Badge tone="notrun">Not a bug</Badge> : null}
                        </span>
                        <span className={cn("mt-0.5 line-clamp-2 text-[13px] leading-snug", dismissed && "line-through decoration-muted-foreground/60")}>{f.title}</span>
                        <span className="mt-0.5 block truncate text-[11.5px] text-muted-foreground">
                          {f.page ? <span className="font-mono">{f.page}</span> : null}{f.page ? " · " : ""}found by {deskName(f.agents?.[0] ?? f.agent, (f.agents?.[0] ?? f.agent).replace(/-\d+$/, ""))}
                        </span>
                      </span>
                    </Link>
                  </motion.li>
                );
              })}
            </AnimatePresence>
          </ul>
        </section>
      ) : null)}
      {dups ? <p className="px-0.5 text-[12px] text-muted-foreground">{dups} duplicate{dups > 1 ? "s" : ""} merged into the findings above.</p> : null}
    </div>
  );
}

// ---------- activity feed ----------

const FEED_ICON: Record<FeedKind, React.ComponentType<{ className?: string }>> = {
  run: Flag, plan: MapIcon, spawn: Send, tool: Wrench, shot: Camera, finding: Pin, review: ShieldCheck, snap: Zap, done: CheckCircle2,
  request: Hand, message: MessageCircle, stop: Square, thinking: Brain, warn: AlertTriangle, compile: FileText,
};
const FEED_TONE: Partial<Record<FeedKind, string>> = { snap: "text-fail", finding: "text-accent-text", warn: "text-review", stop: "text-muted-foreground", done: "text-pass", spawn: "text-signal", review: "text-amber-400" };

export type FeedFilter = "all" | "findings" | "shots" | "lead";

export function ActivityFeed({ model, runId, startMs, filter = "all", onShot, limit = 180 }: { model: RunModel; runId: string; startMs?: number; filter?: FeedFilter; onShot?: (url: string) => void; limit?: number }) {
  const start = startMs ?? (model.startedAt ? Date.parse(model.startedAt) : undefined);
  const keep = (f: FeedItem) =>
    filter === "all" ? true
      : filter === "findings" ? ["finding", "review", "snap"].includes(f.kind)
        : filter === "shots" ? !!f.shot
          : f.agentId === "lead" || f.agentId === "run";
  const items = model.feed.filter(keep).slice(-limit).reverse();
  if (!items.length) return <p className="px-1 py-8 text-center text-[13px] text-muted-foreground">{model.feed.length ? "Nothing here for this filter yet." : "Waiting for the first event."}</p>;
  return (
    <ol className="space-y-0.5">
      {items.map((it) => {
        const Icon = FEED_ICON[it.kind] ?? Sparkles;
        const t = start !== undefined ? Date.parse(it.at) - start : NaN;
        return (
          <li key={it.key} className={cn("group grid grid-cols-[38px_16px_minmax(0,1fr)] items-start gap-2 rounded-[8px] px-1.5 py-1.5 hover:bg-accent/40", it.kind === "snap" && "bg-fail/8")}>
            <span className="pt-px text-right font-mono text-[11px] tabular text-muted-foreground">{Number.isFinite(t) ? duration(t) : ""}</span>
            <Icon className={cn("mt-0.5 size-3.5", FEED_TONE[it.kind] ?? (it.ok === false ? "text-fail" : "text-muted-foreground"))} />
            <span className="min-w-0 text-[12.5px] leading-snug">
              <AgentChip id={it.agentId} className="mr-1.5 text-[12px]" />
              <span className={cn("text-muted-foreground", it.ok === false && "text-fail", it.kind === "snap" && "font-medium text-foreground")}>{it.text}</span>
              {it.shot ? (
                <button type="button" onClick={() => onShot?.(fileUrl(runId, it.shot!))} className="mt-1.5 block overflow-hidden rounded-[6px] border border-border transition-transform hover:scale-[1.02]" aria-label="Open screenshot">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={fileUrl(runId, it.shot)} alt="Screenshot" loading="lazy" className="h-[68px] w-[120px] object-cover object-top" />
                </button>
              ) : null}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

// ---------- team tree ----------

const ROOMS: [string, string][] = [["recon", "Recon"], ["bay", "Testing bay"], ["review", "Review & report"]];

function TeamRow({ a, selected, onSelect, root }: { a: AgentView; selected?: boolean; onSelect?: (id: string) => void; root?: boolean }) {
  const act = ACTIVITY[a.activity];
  const pct = a.stepBudget ? Math.min(1, a.steps / a.stepBudget) : undefined;
  return (
    <button type="button" onClick={() => onSelect?.(a.id)}
      className={cn("relative grid w-full grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_92px_64px_44px] items-center gap-3 rounded-[10px] px-2.5 py-2 text-left text-[13px] transition-colors hover:bg-accent/50",
        selected && "bg-accent ring-1 ring-primary/50", !root && "before:absolute before:-left-4 before:top-1/2 before:h-px before:w-3.5 before:bg-border")}>
      <span className="flex min-w-0 items-center gap-2">
        <span className="size-2.5 shrink-0 rounded-full" style={{ background: roleOf(a.type).color }} />
        <span className="truncate font-medium">{deskName(a.id, a.type)}</span>
        <span className="truncate text-[12px] text-muted-foreground">{roleOf(a.type).label}{a.tier ? ` · ${a.tier}` : ""}</span>
      </span>
      <span className="flex min-w-0 items-center gap-1.5 text-[12.5px]">
        <span className={cn("size-1.5 shrink-0 rounded-full", act.busy && "animate-pulse")} style={{ background: act.color }} />
        <span className="truncate text-muted-foreground">{act.label}{a.lastTool && act.busy ? ` · ${a.lastTool}` : ""}</span>
      </span>
      <span className="flex items-center gap-2" title={a.stepBudget ? `${a.steps} of ${a.stepBudget} steps` : `${a.steps} steps`}>
        <span className="relative h-1 flex-1 rounded-full bg-border">
          {pct !== undefined ? <span className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${pct * 100}%`, background: "var(--chart-1)" }} /> : null}
        </span>
        <span className="w-8 text-right text-[11.5px] tabular text-muted-foreground">{a.steps}</span>
      </span>
      <span className="text-right text-[12.5px] tabular text-muted-foreground">{money(a.costUsd)}</span>
      <span className="text-right text-[12.5px] tabular text-muted-foreground" title={`${a.findings} findings filed`}>{a.findings ? <><Pin className="mr-0.5 inline size-3" />{a.findings}</> : ""}</span>
    </button>
  );
}

export function TeamTree({ team, selected, onSelect }: { team: AgentView[]; selected?: string; onSelect?: (id: string) => void }) {
  const lead = team.find((a) => a.id === "lead");
  const rest = team.filter((a) => a.id !== "lead");
  return (
    <div className="text-[13px]">
      <div className="grid grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_92px_64px_44px] gap-3 px-2.5 pb-1.5 text-[11.5px] font-medium text-muted-foreground">
        <span>Agent</span><span>Doing</span><span>Steps</span><span className="text-right">Cost</span><span className="text-right">Found</span>
      </div>
      {lead ? <TeamRow a={lead} root selected={selected === "lead"} onSelect={onSelect} /> : null}
      {rest.length ? (
        <div className="ml-[15px] space-y-3 border-l border-border pb-1 pl-4 pt-2">
          {ROOMS.map(([room, title]) => {
            const items = rest.filter((a) => roleOf(a.type).room === room || (room === "bay" && roleOf(a.type).room === "command"));
            if (!items.length) return null;
            return (
              <div key={room}>
                <div className="relative mb-0.5 text-[11.5px] font-semibold uppercase tracking-[0.12em] text-muted-foreground before:absolute before:-left-4 before:top-1/2 before:h-px before:w-3 before:bg-border">{title}</div>
                {items.map((a) => <TeamRow key={a.id} a={a} selected={selected === a.id} onSelect={onSelect} />)}
              </div>
            );
          })}
        </div>
      ) : (
        <p className="px-2.5 pt-3 text-[12.5px] text-muted-foreground">The Lead has not assigned anyone yet.</p>
      )}
    </div>
  );
}

// ---------- dialogs ----------

export function ImageLightbox({ url, onClose }: { url: string | null; onClose: () => void }) {
  return (
    <Dialog open={!!url} onOpenChange={(o) => { if (!o) onClose(); }}>
      {url ? (
        <DialogContent title="Screenshot" wide className="max-w-5xl">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={url} alt="Screenshot from the run" className="max-h-[72vh] w-full rounded-[10px] border border-border object-contain" />
          <a href={url} target="_blank" rel="noreferrer" className="mt-3 inline-block text-[13px] text-accent-text hover:underline">Open full size</a>
        </DialogContent>
      ) : null}
    </Dialog>
  );
}

export function AgentDialog({ agent, model, runId, onClose, onShot }: { agent: AgentView | undefined; model: RunModel; runId: string; onClose: () => void; onShot: (url: string) => void }) {
  const a = agent;
  const recent = a ? model.feed.filter((f) => f.agentId === a.id).slice(-12).reverse() : [];
  return (
    <Dialog open={!!a} onOpenChange={(o) => { if (!o) onClose(); }}>
      {a ? (
        <DialogContent wide title={`${deskName(a.id, a.type)} · ${roleOf(a.type).label}`} description={`${ACTIVITY[a.activity].label}${a.model ? ` · ${a.model}` : ""}${a.tier ? ` (${a.tier} tier)` : ""}`}>
          <div className="grid grid-cols-4 gap-2">
            {[["Steps", `${a.steps}${a.stepBudget ? ` / ${a.stepBudget}` : ""}`], ["Cost", money(a.costUsd, 3)], ["Tokens", a.tokens.toLocaleString()], ["Findings", String(a.findings)]].map(([k, v]) => (
              <div key={k} className="rounded-[12px] border border-border bg-card px-3 py-2"><div className="text-[11.5px] text-muted-foreground">{k}</div><div className="text-[15px] font-semibold tabular">{v}</div></div>
            ))}
          </div>
          {a.scope.length ? (
            <div className="mt-4"><div className="mb-1 text-[12px] font-semibold text-muted-foreground">Scope</div><ul className="list-disc space-y-0.5 pl-5 text-[13px]">{a.scope.map((s) => <li key={s}>{s}</li>)}</ul></div>
          ) : null}
          {a.successCriteria.length ? (
            <div className="mt-3"><div className="mb-1 text-[12px] font-semibold text-muted-foreground">Done when</div><ul className="list-disc space-y-0.5 pl-5 text-[13px]">{a.successCriteria.map((s) => <li key={s}>{s}</li>)}</ul></div>
          ) : null}
          {a.summary || a.error ? (
            <div className={cn("mt-4 rounded-[12px] border px-3 py-2 text-[13px]", a.error ? "border-fail/40 bg-fail/8" : "border-border bg-card")}>
              <div className="mb-0.5 text-[12px] font-semibold text-muted-foreground">{a.error ? "What went wrong" : "Its summary"}</div>
              {a.error ?? a.summary}
            </div>
          ) : null}
          {a.shots.length ? (
            <div className="mt-4">
              <div className="mb-1.5 text-[12px] font-semibold text-muted-foreground">Screenshots ({a.shots.length})</div>
              <div className="grid grid-cols-4 gap-2">
                {a.shots.slice(-8).map((s) => (
                  <button key={s} type="button" onClick={() => onShot(fileUrl(runId, s))} className="overflow-hidden rounded-[8px] border border-border transition-transform hover:scale-[1.02]">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={fileUrl(runId, s)} alt="" loading="lazy" className="aspect-[16/10] w-full object-cover object-top" />
                  </button>
                ))}
              </div>
            </div>
          ) : null}
          {recent.length ? (
            <div className="mt-4">
              <div className="mb-1 text-[12px] font-semibold text-muted-foreground">Latest activity</div>
              <ul className="space-y-1 text-[12.5px] text-muted-foreground">{recent.map((f) => <li key={f.key} className={cn(f.ok === false && "text-fail")}>{f.text}</li>)}</ul>
            </div>
          ) : null}
        </DialogContent>
      ) : null}
    </Dialog>
  );
}

// ---------- Reporter chat ----------

const SUGGESTED = ["What is going on right now?", "Which bugs block the release?", "Is anyone stuck?"];

export function ReporterChat({ runId }: { runId: string }) {
  const [msgs, setMsgs] = React.useState<{ q: string; a?: string; err?: string; cost?: number }[]>([]);
  const [q, setQ] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const end = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [msgs]);
  const send = async (text: string) => {
    const question = text.trim();
    if (!question || busy) return;
    setQ("");
    setBusy(true);
    setMsgs((m) => [...m, { q: question }]);
    try {
      const r = await api<{ answer: string; costUsd: number }>(`/api/runs/${runId}/ask`, { method: "POST", json: { question } });
      setMsgs((m) => m.map((x, i) => (i === m.length - 1 ? { ...x, a: r.answer, cost: r.costUsd } : x)));
    } catch (e) {
      setMsgs((m) => m.map((x, i) => (i === m.length - 1 ? { ...x, err: (e as Error).message } : x)));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
        <div className="rounded-[12px] border border-border bg-card px-3 py-2.5 text-[13px] text-muted-foreground">
          Ask the Reporter about this run. It answers from the findings board and the event log only, using the run&apos;s cheap model, so each question costs a fraction of a cent.
        </div>
        {msgs.map((m, i) => (
          <div key={i} className="space-y-1.5">
            <div className="ml-8 rounded-[12px] rounded-br-[4px] bg-primary/12 px-3 py-2 text-[13px]">{m.q}</div>
            <div className={cn("mr-6 whitespace-pre-wrap rounded-[12px] rounded-bl-[4px] border px-3 py-2 text-[13px]", m.err ? "border-fail/40 text-fail" : "border-border bg-card")}>
              {m.err ?? m.a ?? <span className="inline-flex gap-1">{[0, 1, 2].map((d) => <span key={d} className="size-1.5 animate-pulse rounded-full bg-muted-foreground" style={{ animationDelay: `${d * 0.15}s` }} />)}</span>}
              {m.cost !== undefined ? <div className="mt-1 text-[11px] text-muted-foreground">{money(m.cost, 4)}</div> : null}
            </div>
          </div>
        ))}
        <div ref={end} />
      </div>
      {!msgs.length ? (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {SUGGESTED.map((s) => <button key={s} type="button" onClick={() => void send(s)} className="rounded-full border border-border px-2.5 py-1 text-[12px] text-muted-foreground transition-colors hover:border-input hover:text-foreground">{s}</button>)}
        </div>
      ) : null}
      <form className="mt-2 flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); void send(q); }}>
        <Textarea value={q} onChange={(e) => setQ(e.target.value)} rows={2} maxLength={600} placeholder="Ask about this run" className="min-h-0 resize-none text-[13px]"
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(q); } }} aria-label="Question for the Reporter" />
        <Button type="submit" size="icon" disabled={busy || !q.trim()} aria-label="Send question"><Send className="size-4" /></Button>
      </form>
    </div>
  );
}

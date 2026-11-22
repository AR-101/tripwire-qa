"use client";
// Playbooks: what each agent knows and how it works. Edit one and the next run follows it;
// every save runs the same checks as pnpm check:playbooks. Custom playbooks are the ones the
// Lead wrote mid-run when it met something no playbook covered.
import * as React from "react";
import Link from "next/link";
import { AlertTriangle, ArrowLeft, CheckCircle2, Columns2, Eye, PenLine, RefreshCw, Save, Sparkles, Undo2 } from "lucide-react";
import type { PlaybookInfo } from "@/lib/types";
import { api, ApiError, useApi } from "@/lib/api";
import { ago, cn } from "@/lib/utils";
import { Page, PageHeader } from "@/components/shell/app-shell";
import { Button } from "@/components/ui/button";
import { Badge, Callout, Card, Empty, Kbd, Skeleton } from "@/components/ui/primitives";
import { Tip } from "@/components/ui/overlay";
import { Markdown } from "@/components/ui/markdown";
import { SpringButton } from "@/components/motion/spring-button";
import { Segmented } from "@/components/motion/segmented";
import { useToast } from "@/components/motion/toast";

type Kind = PlaybookInfo["kind"];
const KIND_LABEL: Record<Kind, string> = { agent: "Agent playbook", custom: "Written by the Lead", shared: "Shared rules" };
const GROUPS: { kind: Kind; title: string; blurb: string }[] = [
  { kind: "agent", title: "The team", blurb: "One per role. The Lead hands these to the agents it sends in." },
  { kind: "custom", title: "Written by the Lead", blurb: "When the Lead meets something no playbook covers, it writes one mid-run and parks it here for next time." },
  { kind: "shared", title: "Shared rules", blurb: "House rules every agent follows: safety, tools and the bug report format." },
];

type SyncResult = { ok: boolean; output: string };
function useSync() {
  const toast = useToast();
  const [busy, setBusy] = React.useState(false);
  const [out, setOut] = React.useState<SyncResult | null>(null);
  const sync = async () => {
    setBusy(true);
    try {
      const r = await api<SyncResult>("/api/playbooks/sync", { method: "POST" });
      setOut(r);
      toast(r.ok
        ? { title: "Claude Code is in sync", body: "The agents in .claude/agents match these playbooks now.", tone: "success" }
        : { title: "The sync hit a snag", body: "Its output is on the page.", tone: "error" });
    } catch (e) {
      toast({ title: "Could not sync", body: (e as Error).message, tone: "error" });
    } finally { setBusy(false); }
  };
  return { busy, out, sync, clear: () => setOut(null) };
}

function SyncOutput({ out, onClose }: { out: SyncResult; onClose: () => void }) {
  return (
    <Callout tone={out.ok ? "success" : "error"} className="mb-4" title={out.ok ? "Synced to Claude Code" : "The sync did not finish"}
      action={<Button variant="ghost" size="sm" onClick={onClose}>Hide</Button>}>
      <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap font-mono text-[11.5px] leading-relaxed">{out.output || "No output."}</pre>
    </Callout>
  );
}

function SyncButton({ s }: { s: ReturnType<typeof useSync> }) {
  return (
    <Tip content="Claude Code mode reads its own copies in .claude/agents. Sync after editing so both modes follow the same playbook.">
      <span><Button variant="secondary" disabled={s.busy} onClick={() => void s.sync()}><RefreshCw className={cn(s.busy && "animate-spin")} /> Sync to Claude Code</Button></span>
    </Tip>
  );
}

function CheckBadge({ p }: { p: Pick<PlaybookInfo, "ok" | "problems"> }) {
  return p.ok
    ? <Badge tone="pass"><CheckCircle2 className="size-3" /> Checks pass</Badge>
    : <Badge tone="fail"><AlertTriangle className="size-3" /> {p.problems.length} to fix</Badge>;
}

function PlaybookCard({ p }: { p: PlaybookInfo }) {
  // "Lead QA Agent Playbook" reads as "Lead QA Agent" on a card full of playbooks; the full title stays on hover.
  const short = p.title.replace(/\s*\([^)]*\)\s*$/, "").replace(/\s+Playbook$/i, "");
  return (
    <Link href={`/playbooks/${p.name}`}
      className="group relative flex flex-col overflow-hidden rounded-[14px] border border-border bg-card p-4 transition-colors hover:border-input hover:bg-accent/30">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="truncate font-display text-[14.5px] font-semibold" title={p.title}>{short}</h3>
          <p className="truncate font-mono text-[11.5px] text-muted-foreground">{p.name}.md</p>
        </div>
        {p.ok ? (
          <span className="mt-0.5 shrink-0 text-pass" title="Passes the playbook checks"><CheckCircle2 className="size-4" aria-hidden /><span className="sr-only">Checks pass</span></span>
        ) : <CheckBadge p={p} />}
      </div>
      <p className="mt-2 line-clamp-3 text-[12.5px] leading-relaxed text-muted-foreground">{p.mission || "No mission written yet."}</p>
      <div className="mt-auto flex flex-wrap items-center gap-x-2 pt-3 text-[11.5px] text-muted-foreground">
        <span>{p.lines} lines</span>
        {p.kind !== "shared" ? <><span aria-hidden>·</span><span>{p.examples} worked example{p.examples === 1 ? "" : "s"}</span></> : null}
        <span aria-hidden>·</span>
        <span>edited {ago(p.updatedAt)}</span>
      </div>
      <span aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] origin-left scale-x-0 bg-primary transition-transform duration-300 ease-out group-hover:scale-x-100" />
    </Link>
  );
}

export function PlaybooksScreen() {
  const { data, error, loading } = useApi<PlaybookInfo[]>("/api/playbooks");
  const s = useSync();
  const list = data ?? [];
  const broken = list.filter((p) => !p.ok).length;
  return (
    <Page wide>
      <PageHeader title="Playbooks"
        description="What each agent knows and how it works. Edit one and the next run follows it. Every save is checked, so a playbook cannot lose its safety rules by accident."
        actions={<SyncButton s={s} />} />
      {error ? <Callout tone="error" title="Could not load playbooks" className="mb-4">{error}</Callout> : null}
      {s.out ? <SyncOutput out={s.out} onClose={s.clear} /> : null}
      {broken ? (
        <Callout tone="warn" className="mb-4" title={`${broken} playbook${broken === 1 ? " needs" : "s need"} a fix`}>Open it to see what the checks found.</Callout>
      ) : null}
      {loading && !data ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{[0, 1, 2, 3, 4, 5].map((i) => <Skeleton key={i} className="h-[150px] rounded-[14px]" />)}</div>
      ) : GROUPS.map((g) => {
        const items = list.filter((p) => p.kind === g.kind);
        if (!items.length && g.kind !== "custom") return null;
        return (
          <section key={g.kind} className="mb-8" aria-labelledby={`pb-${g.kind}`}>
            <div className="mb-3 flex items-end justify-between gap-3">
              <div>
                <h2 id={`pb-${g.kind}`} className="font-display text-[17px] font-semibold">{g.title}</h2>
                <p className="text-[13px] text-muted-foreground">{g.blurb}</p>
              </div>
              <span className="text-[12px] tabular text-muted-foreground">{items.length}</span>
            </div>
            {items.length ? (
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{items.map((p) => <PlaybookCard key={p.name} p={p} />)}</div>
            ) : (
              <Empty icon={<Sparkles />} title="Nothing from the Lead yet">
                When the Lead spots something no playbook covers, say a chat widget or a booking calendar, it writes a custom playbook mid-run and parks it here. Edit it like any other.
              </Empty>
            )}
          </section>
        );
      })}
    </Page>
  );
}

type View = "edit" | "split" | "preview";

export function PlaybookScreen({ name }: { name: string }) {
  const toast = useToast();
  const { data, error, loading, setData } = useApi<PlaybookInfo>(`/api/playbooks/${name}`);
  const [text, setText] = React.useState<string | null>(null);
  const [base, setBase] = React.useState("");
  const [view, setView] = React.useState<View>("split");
  const [saving, setSaving] = React.useState(false);
  const [problems, setProblems] = React.useState<string[] | null>(null);
  const [justSaved, setJustSaved] = React.useState(false);
  const s = useSync();

  React.useEffect(() => {
    if (data?.content !== undefined && text === null) { setText(data.content); setBase(data.content); }
  }, [data, text]);
  const value = text ?? "";
  const dirty = text !== null && text !== base;

  const save = React.useCallback(async () => {
    if (!dirty || saving) return;
    const sent = value;
    setSaving(true);
    try {
      const r = await api<PlaybookInfo>(`/api/playbooks/${name}`, { method: "PUT", json: { content: sent } });
      const lf = sent.replace(/\r\n/g, "\n");
      const stored = lf.endsWith("\n") ? lf : `${lf}\n`;
      setBase(stored);
      setText((t) => (t === sent ? stored : t));
      setData({ ...r, content: stored });
      setProblems(null);
      setJustSaved(true);
      toast({ title: "Saved", body: "The next run follows the new version.", tone: "success" });
    } catch (e) {
      if (e instanceof ApiError && e.status === 422) {
        const list = e.message.replace(/^Not saved:\s*/, "").replace(/\.$/, "").split("; ").filter(Boolean);
        setProblems(list);
        toast({ title: "Not saved yet", body: `${list.length} thing${list.length === 1 ? "" : "s"} to fix first.`, tone: "error" });
      } else toast({ title: "Could not save", body: (e as Error).message, tone: "error" });
    } finally { setSaving(false); }
  }, [dirty, saving, value, name, setData, toast]);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); void save(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [save]);
  React.useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  const guard = (e: React.MouseEvent) => { if (dirty && !window.confirm("Leave without saving your changes?")) e.preventDefault(); };

  if (error && !data) return <Page><Empty title="No playbook by that name" action={<Button asChild variant="secondary"><Link href="/playbooks">All playbooks</Link></Button>}>{error}</Empty></Page>;
  if (loading || !data) return <Page wide><Skeleton className="mb-6 h-16 w-1/2" /><Skeleton className="h-[560px] rounded-[16px]" /></Page>;

  const shown = problems ?? (data.ok ? [] : data.problems);
  const lines = value.split("\n").length;
  const pane = "flex h-[calc(100vh-215px)] min-h-[520px] flex-col overflow-hidden p-0";

  return (
    <Page wide>
      <PageHeader back={<Link href="/playbooks" onClick={guard} className="inline-flex items-center gap-1 hover:text-foreground"><ArrowLeft className="size-3.5" /> Playbooks</Link>}
        title={data.title}
        description={
          <span className="inline-flex flex-wrap items-center gap-1.5">
            <Badge tone={data.kind === "custom" ? "amber" : "neutral"}>{KIND_LABEL[data.kind]}</Badge>
            <span className="font-mono text-[12.5px]">playbooks/{data.name}.md</span>
            {data.kind !== "shared" ? <span>· {data.examples} worked example{data.examples === 1 ? "" : "s"}</span> : null}
            {!dirty && !problems ? <CheckBadge p={data} /> : null}
          </span>
        }
        actions={
          <>
            <Segmented<View> ariaLabel="Layout" size="sm" value={view} onChange={setView} options={[
              { id: "edit", label: "Write", icon: <PenLine className="size-3.5" /> },
              { id: "split", label: "Both", icon: <Columns2 className="size-3.5" /> },
              { id: "preview", label: "Preview", icon: <Eye className="size-3.5" /> },
            ]} />
            <Button variant="ghost" disabled={!dirty || saving} onClick={() => { setText(base); setProblems(null); }}><Undo2 /> Discard</Button>
            <SpringButton burst disabled={!dirty || saving} onClick={() => void save()}><Save /> {saving ? "Saving" : "Save"}</SpringButton>
          </>
        } />

      {shown.length ? (
        <Callout tone={problems ? "error" : "warn"} className="mb-4" title={problems ? "Not saved. The checks want a few things first" : "This playbook does not pass the checks right now"}>
          <ul className="mt-1 list-disc space-y-0.5 pl-4">{shown.map((p) => <li key={p}>{p}</li>)}</ul>
        </Callout>
      ) : null}
      {justSaved && !dirty && !s.out ? (
        <Callout tone="success" className="mb-4" title="Saved" action={<SyncButton s={s} />}>
          App mode uses it on the next run. Claude Code mode reads its own copy, so sync to bring that one along.
        </Callout>
      ) : null}
      {s.out ? <SyncOutput out={s.out} onClose={s.clear} /> : null}

      <div className={cn("grid gap-4", view === "split" && "xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]")}>
        {view !== "preview" ? (
          <Card className={cn(pane, "transition-colors focus-within:border-primary/60")}>
            <div className="flex items-center justify-between border-b border-border px-4 py-2 text-[12px] text-muted-foreground">
              <span className="font-mono">{data.name}.md</span>
              {dirty ? <span className="font-medium text-accent-text">Unsaved changes</span> : <span>Saved {ago(data.updatedAt)}</span>}
            </div>
            {/* wrap="off": playbooks are hard-wrapped near 80 columns, so soft wrapping would break lines mid-sentence */}
            <textarea value={value} onChange={(e) => setText(e.target.value)} spellCheck={false} wrap="off" aria-label={`Edit ${data.title}`}
              className="min-h-0 flex-1 resize-none overflow-auto bg-transparent p-4 font-mono text-[12px] leading-[1.7] text-foreground outline-none" />
            <div className="flex items-center justify-between border-t border-border px-4 py-2 text-[11.5px] text-muted-foreground">
              <span className="tabular">{lines} lines · {value.length.toLocaleString()} characters</span>
              <span className="inline-flex items-center gap-1"><Kbd>Ctrl</Kbd> + <Kbd>S</Kbd> saves</span>
            </div>
          </Card>
        ) : null}
        {view !== "edit" ? (
          <Card className={pane}>
            <div className="border-b border-border px-4 py-2 text-[12px] text-muted-foreground">Preview</div>
            <div className="min-h-0 flex-1 overflow-auto p-5"><Markdown text={value} /></div>
          </Card>
        ) : null}
      </div>
    </Page>
  );
}

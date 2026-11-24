"use client";
// Regression Library: journeys the team saved (a fixed bug, a flow worth guarding) with
// their last result. Pick some and re-run them: a regression run replays only these steps,
// so it is the cheapest run there is.
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import { useReducedMotion } from "@/lib/reduced-motion";
import { Check, ChevronDown, Leaf, Play, Repeat, Search, X } from "lucide-react";
import type { Project, SavedCase, Settings } from "@/lib/types";
import { api, useApi } from "@/lib/api";
import { cn, money, runTitle } from "@/lib/utils";
import { Page, PageHeader } from "@/components/shell/app-shell";
import { Button } from "@/components/ui/button";
import { Badge, Callout, Card, Empty, Field, Input, Kbd, Label, Select, Skeleton } from "@/components/ui/primitives";
import { Dialog, DialogContent } from "@/components/ui/overlay";
import { SpringButton } from "@/components/motion/spring-button";
import { SmearToggle } from "@/components/motion/smear-toggle";
import { Segmented } from "@/components/motion/segmented";
import { useToast } from "@/components/motion/toast";
import { JourneysSection } from "@/components/screens/journeys";

type Browser = "chromium" | "firefox" | "webkit";
type Result = "passed" | "failed" | "noted" | "never";
type Filter = "all" | "failed" | "passed" | "never";
const BROWSERS: { id: Browser; label: string }[] = [{ id: "chromium", label: "Chromium" }, { id: "firefox", label: "Firefox" }, { id: "webkit", label: "WebKit" }];

/** "passed (2026-11-20)" and "failed" come from App mode; Claude Code mode may leave a short note instead. */
export function resultOf(c: SavedCase): Result {
  const r = c.lastResult?.trim();
  if (!r) return "never";
  if (/^pass/i.test(r)) return "passed";
  if (/^fail/i.test(r)) return "failed";
  return "noted";
}

function ResultBadge({ c }: { c: SavedCase }) {
  const r = resultOf(c);
  if (r === "passed") return <Badge tone="pass"><Check className="size-3" strokeWidth={3} /> Passed</Badge>;
  if (r === "failed") return <Badge tone="fail"><X className="size-3" strokeWidth={3} /> Failed</Badge>;
  if (r === "never") return <Badge tone="notrun">Not re-run yet</Badge>;
  return <Badge tone="neutral" title={c.lastResult}>{(c.lastResult ?? "").slice(0, 28)}</Badge>;
}

function CaseCard({ c, selected, onToggle }: { c: SavedCase; selected: boolean; onToggle: () => void }) {
  const [open, setOpen] = React.useState(false);
  const steps = open ? c.steps : c.steps.slice(0, 3);
  const expected = Object.entries(c.expectedValues ?? {});
  const when = /\((\d{4}-\d{2}-\d{2})\)/.exec(c.lastResult ?? "")?.[1] ?? (c.lastRunAt ? c.lastRunAt.slice(0, 10) : null);
  return (
    <Card className={cn("flex w-full flex-col p-4 transition-colors", selected && "border-primary/60 bg-primary/[0.04]")}>
      <div className="flex items-start gap-3">
        <button type="button" role="checkbox" aria-checked={selected} aria-label={`Pick ${c.name}`} onClick={onToggle}
          className={cn("mt-0.5 grid size-[18px] shrink-0 place-items-center rounded-[5px] border transition-colors", selected ? "border-primary bg-primary text-primary-foreground" : "border-input hover:border-primary/60")}>
          {selected ? <Check className="size-3" strokeWidth={3} /> : null}
        </button>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <h3 className="min-w-0 break-words font-mono text-[13px] font-semibold leading-snug">{c.name}</h3>
            <ResultBadge c={c} />
          </div>
          <p className="mt-0.5 text-[12.5px] text-muted-foreground">{[c.journey, c.environment].filter(Boolean).join(" · ") || "No journey noted"}</p>
        </div>
      </div>
      <ol className="mt-3 space-y-1.5 pl-[30px]">
        {steps.map((s, i) => (
          <li key={i} className="flex gap-2.5 text-[12.5px] leading-snug">
            <span className="mt-px grid size-5 shrink-0 place-items-center rounded-full border border-border bg-secondary font-mono text-[10.5px] text-muted-foreground">{i + 1}</span>
            <span className="min-w-0 break-words">{s}</span>
          </li>
        ))}
      </ol>
      {c.steps.length > 3 ? (
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open}
          className="ml-[30px] mt-1.5 inline-flex items-center gap-1 self-start text-[12px] text-muted-foreground hover:text-foreground">
          <ChevronDown className={cn("size-3.5 transition-transform", open && "rotate-180")} /> {open ? "Fewer steps" : `All ${c.steps.length} steps`}
        </button>
      ) : null}
      {expected.length ? (
        <div className="mt-3 flex flex-wrap gap-1.5 pl-[30px]">
          {expected.map(([k, v]) => (
            <span key={k} className="rounded-[6px] border border-border bg-secondary/60 px-1.5 py-0.5 font-mono text-[11px]">{k} = {typeof v === "string" ? v : JSON.stringify(v)}</span>
          ))}
        </div>
      ) : null}
      <div className="mt-auto pt-3">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-border pl-[30px] pt-3 text-[12px] text-muted-foreground">
          {c.lastRun ? <Link href={`/runs/${c.lastRun.id}/report`} className="hover:text-foreground hover:underline">Last run {runTitle(c.lastRun.id)}</Link>
            : when ? <span>Last checked {new Date(`${when}T12:00:00Z`).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</span>
            : resultOf(c) === "never" ? <span>Saved, never replayed</span> : <span>Result from the run that saved it</span>}
          {c.savedBy ? <><span aria-hidden>·</span><span>saved by {c.savedBy}</span></> : null}
          {c.tags?.map((t) => <Badge key={t} tone="neutral">{t}</Badge>)}
        </div>
      </div>
    </Card>
  );
}

function RerunDialog({ open, onOpenChange, ids, cases }: { open: boolean; onOpenChange: (v: boolean) => void; ids: string[]; cases: SavedCase[] }) {
  const router = useRouter();
  const toast = useToast();
  const { data: projects } = useApi<Project[]>(open ? "/api/projects" : null);
  const { data: prov } = useApi<Settings>(open ? "/api/providers" : null);
  const { data: eng } = useApi<{ engines: Record<Browser, boolean>; install: string | null }>(open ? "/api/engines" : null);
  const { data: active } = useApi<{ id: string }[]>(open ? "/api/runs/active" : null, { refreshMs: 4000 });
  const [pid, setPid] = React.useState("");
  const [budget, setBudget] = React.useState("");
  const [browsers, setBrowsers] = React.useState<Browser[]>(["chromium"]);
  const [free, setFree] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);
  const guess = cases.find((c) => ids.includes(c.id) && c.project)?.project;
  React.useEffect(() => { if (open) setErr(null); }, [open]);
  React.useEffect(() => {
    if (!pid && projects?.length) setPid((projects.find((p) => p.name === guess) ?? projects[0]).id);
  }, [pid, projects, guess]);

  const project = projects?.find((p) => p.id === pid);
  const budgetValue = budget === "" ? Math.min(project?.budgetUsd ?? prov?.runDefaults.budgetUsd ?? 1, 1) : Number(budget);
  const anyKey = (prov?.providers ?? []).some((p) => p.id !== "ollama" && p.configured);
  const problems: string[] = [];
  if (projects && !projects.length) problems.push("Add a project first.");
  else if (!project) problems.push("Pick a project.");
  if (!ids.length) problems.push("Pick at least one case.");
  if (!browsers.length) problems.push("Pick at least one browser.");
  if (!(budgetValue >= 0.05 && budgetValue <= 100)) problems.push("Set a budget between $0.05 and $100.");
  if (free && prov?.ollama && !prov.ollama.reachable) problems.push("Free mode needs Ollama running.");
  if (!free && prov && !anyKey) problems.push("Add an API key in Settings, or turn on Free mode.");
  if (active?.length) problems.push("Another run is still going. One at a time keeps the browsers sane.");

  const start = async () => {
    if (problems.length || !project) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ id: string }>("/api/regression/run", {
        method: "POST",
        json: { projectId: project.id, budgetUsd: Math.round(budgetValue * 100) / 100, browsers, freeMode: free, caseIds: ids },
      });
      toast({ title: "Replaying the library", body: `${ids.length} case${ids.length === 1 ? "" : "s"} on ${project.name}. Watch them on the floor.`, tone: "success" });
      onOpenChange(false);
      router.push(`/runs/${r.id}`);
    } catch (e) {
      setErr((e as Error).message);
    } finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title={`Re-run ${ids.length} saved case${ids.length === 1 ? "" : "s"}`} description="The team replays only these steps and tells you what broke again. No exploring, so it stays cheap.">
        <div className="space-y-4">
          <Field label="Project">
            <Select value={pid} onChange={(e) => setPid(e.target.value)} disabled={!projects?.length} aria-label="Project">
              {(projects ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </Select>
          </Field>
          <div className="space-y-1.5">
            <Label>Browsers</Label>
            <div className="flex flex-wrap gap-2">
              {BROWSERS.map((b) => {
                const on = browsers.includes(b.id);
                const missing = eng ? !eng.engines[b.id] : false;
                return (
                  <button key={b.id} type="button" aria-pressed={on} disabled={missing}
                    onClick={() => setBrowsers(on ? browsers.filter((x) => x !== b.id) : [...browsers, b.id])}
                    className={cn("inline-flex h-9 items-center gap-2 rounded-[10px] border px-3 text-[13px] transition-colors disabled:cursor-not-allowed disabled:opacity-45",
                      on ? "border-primary/60 bg-primary/10" : "border-border hover:border-input hover:bg-accent/40")}>
                    <span className={cn("grid size-4 place-items-center rounded-[5px] border", on ? "border-primary bg-primary text-primary-foreground" : "border-input")}>{on ? <Check className="size-3" strokeWidth={3} /> : null}</span>
                    {b.label}{missing ? <span className="text-[11.5px] text-muted-foreground">not installed</span> : null}
                  </button>
                );
              })}
            </div>
            {eng?.install ? <p className="text-[12px] text-muted-foreground">Install the missing ones with <Kbd>{eng.install}</Kbd></p> : null}
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Budget cap (USD)" className="w-[150px]">
              <Input type="number" inputMode="decimal" min={0.05} max={100} step={0.05} aria-label="Budget cap in US dollars"
                value={budget === "" ? String(budgetValue) : budget} onChange={(e) => setBudget(e.target.value)} />
            </Field>
            <div className="flex flex-wrap gap-1.5 pb-0.5">
              {[0.25, 0.5, 1, 2].map((v) => (
                <button key={v} type="button" onClick={() => setBudget(String(v))} aria-pressed={budgetValue === v}
                  className={cn("h-8 rounded-full border px-3 text-[12.5px] tabular transition-colors", budgetValue === v ? "border-primary/60 bg-primary/12 text-accent-text" : "border-border text-muted-foreground hover:text-foreground")}>{money(v)}</button>
              ))}
            </div>
          </div>
          <div className="flex items-center justify-between gap-3 rounded-[12px] border border-border px-3.5 py-2.5">
            <p className="text-[12.5px] text-muted-foreground">{prov?.ollama?.reachable ? "Replay on Ollama: no keys, no bill, nothing leaves this computer." : "Free mode needs Ollama running on this computer."}</p>
            <SmearToggle checked={free} onChange={setFree} disabled={!prov?.ollama?.reachable}
              label={<span className="inline-flex items-center gap-1.5 text-[13px] font-medium"><Leaf className="size-3.5 text-pass" /> Free mode</span>} />
          </div>
          {problems.length ? <ul className="space-y-0.5 text-[12.5px] text-muted-foreground">{problems.map((p) => <li key={p}>· {p}</li>)}</ul> : null}
          {err ? <Callout tone="error" title="Could not start the re-run">{err}</Callout> : null}
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
            <SpringButton burst disabled={busy || problems.length > 0} onClick={() => void start()}><Repeat /> {busy ? "Starting" : "Start the re-run"}</SpringButton>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function RegressionScreen() {
  const reduce = useReducedMotion();
  const { data, error, loading } = useApi<SavedCase[]>("/api/regression", { refreshMs: 15000 });
  const [q, setQ] = React.useState("");
  const [filter, setFilter] = React.useState<Filter>("all");
  const [sel, setSel] = React.useState<string[]>([]);
  const [open, setOpen] = React.useState(false);
  const cases = data ?? [];
  const count = (f: Filter) => cases.filter((c) => f === "all" || resultOf(c) === f).length;
  const needle = q.trim().toLowerCase();
  const shown = cases.filter((c) => (filter === "all" || resultOf(c) === filter)
    && (!needle || `${c.name} ${c.journey ?? ""} ${(c.tags ?? []).join(" ")} ${c.steps.join(" ")}`.toLowerCase().includes(needle)));
  const toggle = (id: string) => setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const ids = sel.length ? sel : shown.map((c) => c.id);
  const allShownPicked = shown.length > 0 && shown.every((c) => sel.includes(c.id));
  const failed = count("failed");
  const label = sel.length ? `Re-run ${sel.length} picked` : filter === "all" && !needle ? `Re-run all ${cases.length}` : `Re-run ${shown.length} shown`;

  return (
    <Page wide>
      <PageHeader title="Saved tests"
        description="Things worth checking again: after a fix, before a release, or any time you want to be sure." />
      <JourneysSection />
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-[17px] font-semibold"><Repeat className="size-4 text-primary" /> Cases the team replays</h2>
          <p className="mt-0.5 max-w-[640px] text-[13px] text-muted-foreground">Written in plain words by the testers. The team reads the steps and tries them again, so this uses an AI model and a small budget.</p>
        </div>
        {cases.length ? (
          <div className="flex items-center gap-2">
            {sel.length ? <Button variant="ghost" onClick={() => setSel([])}>Clear {sel.length}</Button> : null}
            <Button variant="outline" onClick={() => setOpen(true)} disabled={!ids.length}><Repeat /> {label}</Button>
          </div>
        ) : null}
      </div>
      {error ? <Callout tone="error" title="Could not load the library" className="mb-4">{error}</Callout> : null}
      {failed ? (
        <Callout tone="warn" className="mb-4" title={`${failed} case${failed === 1 ? "" : "s"} failed last time`}>
          Something those journeys guard broke again. Re-run them after the fix to watch the wire hold.
        </Callout>
      ) : null}
      {cases.length ? (
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <Segmented ariaLabel="Filter by last result" size="sm" value={filter} onChange={setFilter} options={[
            { id: "all", label: `All ${cases.length}` },
            { id: "failed", label: `Failed ${count("failed")}` },
            { id: "passed", label: `Passed ${count("passed")}` },
            { id: "never", label: `Not re-run ${count("never")}` },
          ]} />
          <div className="relative w-[280px]">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search names, steps or tags" aria-label="Search saved cases" className="h-9 pl-9" />
          </div>
          {shown.length ? (
            <button type="button" className="ml-auto text-[12.5px] text-muted-foreground hover:text-foreground"
              onClick={() => setSel(allShownPicked ? sel.filter((id) => !shown.some((c) => c.id === id)) : [...new Set([...sel, ...shown.map((c) => c.id)])])}>
              {allShownPicked ? "Unpick these" : "Pick all shown"}
            </button>
          ) : null}
        </div>
      ) : null}
      {loading && !data ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-[220px] rounded-[22px]" />)}</div>
      ) : shown.length ? (
        <motion.div layout={!reduce} className="grid items-stretch gap-3 md:grid-cols-2 xl:grid-cols-3">
          <AnimatePresence initial={false}>
            {shown.map((c) => (
              <motion.div key={c.id} layout={!reduce} className="flex" initial={reduce ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }}>
                <CaseCard c={c} selected={sel.includes(c.id)} onToggle={() => toggle(c.id)} />
              </motion.div>
            ))}
          </AnimatePresence>
        </motion.div>
      ) : cases.length ? (
        <Empty title="Nothing matches">Try another filter or search.</Empty>
      ) : (
        <Empty icon={<Repeat />} title="No saved cases yet" action={<Button asChild><Link href="/runs/new"><Play className="fill-current" /> Start a full run</Link></Button>}>
          Testers save a case when a journey is worth guarding: a fixed bug, a checkout, a login. Run the team once and the good ones land here, ready to replay.
        </Empty>
      )}
      <RerunDialog open={open} onOpenChange={setOpen} ids={ids} cases={cases} />
    </Page>
  );
}

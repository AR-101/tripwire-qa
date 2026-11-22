"use client";
// New Run: project, target, run type, browsers, budget, models per agent and Free mode.
// Start posts to /api/runs and drops you on the QA Floor to watch the team arrive.
import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import { useReducedMotion } from "@/lib/reduced-motion";
import { Check, Cpu, GitBranch, Leaf, Play, SlidersHorizontal, Users, Wallet, Zap } from "lucide-react";
import type { Branches, Project, SavedCase, Settings } from "@/lib/types";
import { api, useApi } from "@/lib/api";
import { cn, money, runTitle } from "@/lib/utils";
import { Page, PageHeader } from "@/components/shell/app-shell";
import { Button } from "@/components/ui/button";
import { Badge, Callout, Card, Checkbox, Empty, Field, Input, Kbd, Select, Skeleton, SubHead, Textarea } from "@/components/ui/primitives";
import { SpringButton } from "@/components/motion/spring-button";
import { SmearToggle } from "@/components/motion/smear-toggle";
import { Segmented } from "@/components/motion/segmented";
import { useToast } from "@/components/motion/toast";
import { Tip } from "@/components/ui/overlay";

type Kind = "full" | "smoke" | "regression" | "pr" | "crowd";
type Browser = "chromium" | "firefox" | "webkit";
export type Role = "lead" | "strong" | "cheap" | "reviewer" | "fallback";
export type Providers = Settings & { ollama?: { reachable: boolean; url: string; models: string[]; error?: string } };

export const PROVIDER_NAME: Record<string, string> = { anthropic: "Anthropic", google: "Google", xai: "xAI", openai: "OpenAI", ollama: "Ollama (on this computer)" };
const BROWSERS: { id: Browser; label: string; hint: string }[] = [
  { id: "chromium", label: "Chromium", hint: "Chrome and Edge" },
  { id: "firefox", label: "Firefox", hint: "Gecko" },
  { id: "webkit", label: "WebKit", hint: "Safari" },
];
export const ROLES: { id: Role; label: string; hint: string }[] = [
  { id: "lead", label: "Lead", hint: "Plans the run, sends the team in, judges findings." },
  { id: "strong", label: "Strong tier", hint: "Recon and the trickier testers. Accuracy matters most here." },
  { id: "cheap", label: "Cheap tier", hint: "Most testers. They do the clicking, so most of the spend." },
  { id: "reviewer", label: "Reviewer", hint: "Double-checks High and Critical bugs before they trip the wire." },
  { id: "fallback", label: "Fallback", hint: "Steps in when a provider is down or rate limited." },
];
const KIND_COPY: Record<Kind, string> = {
  full: "The whole team: recon maps the site, the Lead plans, testers spread out, reviewers confirm, the Reporter writes it up.",
  smoke: "A quick lap over the critical flows. Cheap, fast, good before a deploy.",
  regression: "Re-run the journeys saved in your regression library and flag anything that broke again.",
  crowd: "Not a bug hunt. A crowd of simulated users, each a different persona, tries one goal the way that person would. Tripwire counts who made it, who gave up and where.",
  pr: "Test what a branch changed. Change Impact reads the diff, only the agents that matter go in, and bugs that were already on the base branch get listed without counting against it.",
};

export type ModelOption = { value: string; label: string; disabled?: boolean };
/** Model choices grouped for a select: saved defaults, each provider's two defaults (off without a key), then local Ollama models. */
export function modelOptions(prov: Providers | undefined): [string, ModelOption[]][] {
  const groups = new Map<string, ModelOption[]>();
  const add = (g: string, o: ModelOption) => {
    const list = groups.get(g) ?? [];
    if (!list.some((x) => x.value === o.value)) list.push(o);
    groups.set(g, list);
  };
  for (const v of Object.values(prov?.models ?? {})) if (v) add("Your defaults", { value: v, label: v });
  for (const p of prov?.providers ?? []) {
    if (p.id === "ollama") continue;
    for (const m of [p.defaults.strong, p.defaults.cheap]) add(PROVIDER_NAME[p.id] ?? p.id, { value: `${p.id}:${m}`, label: `${m}${p.configured ? "" : " (needs a key)"}`, disabled: !p.configured });
  }
  if (prov?.ollama?.reachable) for (const m of prov.ollama.models) add(PROVIDER_NAME.ollama, { value: `ollama:${m}`, label: m });
  return [...groups.entries()];
}

export function NewRunScreen({ projectId, kind: initialKind }: { projectId?: string; kind?: string }) {
  const router = useRouter();
  const toast = useToast();
  const reduce = useReducedMotion();
  const { data: projects, loading: loadingProjects } = useApi<Project[]>("/api/projects");
  const { data: prov } = useApi<Providers>("/api/providers");
  const { data: eng } = useApi<{ engines: Record<Browser, boolean>; install: string | null }>("/api/engines");
  const { data: cases } = useApi<SavedCase[]>("/api/regression");
  const { data: active } = useApi<{ id: string }[]>("/api/runs/active", { refreshMs: 4000 });

  const [pid, setPid] = React.useState(projectId ?? "");
  const [target, setTarget] = React.useState("");
  const [kind, setKind] = React.useState<Kind>(initialKind === "smoke" || initialKind === "regression" || initialKind === "pr" || initialKind === "crowd" ? initialKind : "full");
  const [crowdUsers, setCrowdUsers] = React.useState("8");
  const [crowdGoal, setCrowdGoal] = React.useState("");
  const [crowdSeed, setCrowdSeed] = React.useState("");
  const [challenge, setChallenge] = React.useState<"" | "serious" | "all" | "off">("");
  const [repo, setRepo] = React.useState<string | null>(null);
  const [repoQuery, setRepoQuery] = React.useState("");
  const [base, setBase] = React.useState("");
  const [head, setHead] = React.useState("");
  const [prTitle, setPrTitle] = React.useState("");
  const [browsersPick, setBrowsers] = React.useState<Browser[] | null>(null);
  const [budget, setBudget] = React.useState("");
  const [free, setFree] = React.useState(false);
  const [models, setModels] = React.useState<Partial<Record<Role, string>>>({});
  const [advanced, setAdvanced] = React.useState(false);
  const [moreKinds, setMoreKinds] = React.useState(false);
  const [concurrency, setConcurrency] = React.useState("");
  const [maxAgents, setMaxAgents] = React.useState("");
  const [notes, setNotes] = React.useState("");
  const [picked, setPicked] = React.useState<string[] | null>(null);
  const [starting, setStarting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const project = projects?.find((p) => p.id === pid) ?? (projects?.length === 1 ? projects[0] : undefined);
  React.useEffect(() => { if (!pid && projects?.length) setPid(projects[0].id); }, [pid, projects]);
  React.useEffect(() => { if (project) setTarget((t) => (project.targets.some((x) => x.url === t) ? t : project.targets[0]?.url ?? "")); }, [project]);
  const defaults = prov?.runDefaults;
  // Browsers and the challenge round start from Settings until they are changed for this run.
  const usual = (defaults?.browsers ?? ["chromium"]).filter((b) => !eng || eng.engines[b]);
  const browsers: Browser[] = browsersPick ?? (usual.length ? usual : ["chromium"]);
  const usualChallenge = defaults && defaults.challenge !== "project" ? defaults.challenge : "";
  const budgetValue = budget === "" ? project?.budgetUsd ?? defaults?.budgetUsd ?? 2 : Number(budget);
  const caseIds = picked ?? (cases ?? []).map((c) => c.id);
  const running = active?.[0];
  const targetEnv = project?.targets.find((t) => t.url === target)?.env;

  // Branch or PR: a local git folder (the project's repo when it is a path) and its branches.
  const repoValue = repo ?? (project?.repoUrl && !/^https?:/i.test(project.repoUrl) ? project.repoUrl : "");
  React.useEffect(() => { const t = setTimeout(() => setRepoQuery(repoValue.trim()), 350); return () => clearTimeout(t); }, [repoValue]);
  const { data: br, error: brError } = useApi<Branches>(kind === "pr" ? `/api/git/branches${repoQuery ? `?repo=${encodeURIComponent(repoQuery)}` : ""}` : null);
  const branchOk = !!br && !brError;
  React.useEffect(() => {
    if (!br) return;
    const names = br.branches.map((b) => b.name);
    setBase((b) => (names.includes(b) ? b : br.base ?? ""));
    setHead((h) => (names.includes(h) ? h : (br.current && br.current !== br.base ? br.current : names.find((n) => n !== br.base)) ?? ""));
  }, [br]);

  const options = React.useMemo(() => modelOptions(prov), [prov]);
  const anyKey = (prov?.providers ?? []).some((p) => p.id !== "ollama" && p.configured);

  const problems: string[] = [];
  if (!project) problems.push("Pick a project.");
  if (!browsers.length) problems.push("Pick at least one browser.");
  if (!(budgetValue >= 0.05 && budgetValue <= 100)) problems.push("Set a budget between $0.05 and $100.");
  if (free && prov?.ollama && !prov.ollama.reachable) problems.push("Free mode needs Ollama running.");
  if (free && prov?.ollama?.reachable && !prov.ollama.models.length) problems.push("Free mode needs at least one Ollama model.");
  if (!free && prov && !anyKey) problems.push("Add an API key in Settings, or turn on Free mode.");
  if (kind === "regression" && cases && !caseIds.length) problems.push("Pick at least one saved case.");
  if (kind === "crowd" && !(Number(crowdUsers) >= 2 && Number(crowdUsers) <= 50)) problems.push("A crowd is 2 to 50 users.");
  if (kind === "pr") {
    if (brError) problems.push("Point the repository field at a local git folder.");
    else if (branchOk && (!base || !head)) problems.push("Pick the base and head branches.");
    else if (base && base === head) problems.push("Pick two different branches.");
  }
  if (running) problems.push("Another run is still going.");

  const start = async () => {
    if (problems.length || !project) return;
    setStarting(true);
    setError(null);
    try {
      const chosen = Object.fromEntries(Object.entries(models).filter(([, v]) => v));
      const res = await api<{ id: string }>("/api/runs", {
        method: "POST",
        json: {
          projectId: project.id, kind, budgetUsd: Math.round(budgetValue * 100) / 100, browsers, freeMode: free,
          ...(kind === "pr" ? { pr: { base, head, ...(repoValue.trim() ? { repo: repoValue.trim() } : {}), ...(prTitle.trim() ? { title: prTitle.trim() } : {}) } } : { target }),
          ...(!free && Object.keys(chosen).length ? { models: chosen } : {}),
          ...(concurrency ? { concurrency: Number(concurrency) } : {}),
          ...(maxAgents ? { maxAgents: Number(maxAgents) } : {}),
          ...(kind === "regression" ? { caseIds } : {}),
          ...(kind === "crowd" ? { crowd: { users: Number(crowdUsers) || 8, ...(crowdGoal.trim() ? { goal: crowdGoal.trim() } : {}), ...(crowdSeed.trim() ? { seed: /^\d+$/.test(crowdSeed.trim()) ? Number(crowdSeed.trim()) : crowdSeed.trim() } : {}) } } : {}),
          ...((challenge || usualChallenge) && kind !== "pr" && kind !== "crowd" ? { challenge: challenge || usualChallenge } : {}),
          ...(notes.trim() ? { notes: notes.trim() } : {}),
        },
      });
      toast(kind === "pr"
        ? { title: "Building both branches", body: "Change Impact reads the diff while the builds come up.", tone: "success" }
        : { title: "The Lead is on it", body: "Watch the team walk in on the QA Floor.", tone: "success" });
      router.push(`/runs/${res.id}`);
    } catch (e) {
      setStarting(false);
      setError((e as Error).message);
    }
  };

  if (loadingProjects && !projects) return <Page wide><Skeleton className="mb-6 h-16 w-1/2" /><Skeleton className="h-[520px] rounded-[22px]" /></Page>;
  if (projects && !projects.length) {
    return (
      <Page>
        <PageHeader title="New run" />
        <Empty title="Add a project first" action={<Button asChild><Link href="/projects/new">Add a project</Link></Button>}>The team needs to know which site it may test.</Empty>
      </Page>
    );
  }

  const mainKind = kind === "full" || kind === "smoke";
  const summary = [
    browsers.map((b) => BROWSERS.find((x) => x.id === b)!.label).join(", ") || "no browser",
    `up to ${money(budgetValue)}`,
    free ? "free local models" : Object.values(models).some(Boolean) ? "your model picks" : "your usual models",
  ].join(" · ");

  return (
    <Page>
      <div className="mx-auto max-w-[760px]">
        <header className="mb-7 text-center">
          <h1 className="font-display text-[40px] font-semibold leading-[1.05] tracking-tight">What should the team test?</h1>
          <p className="mt-2 text-[15px] text-muted-foreground">Pick a site, pick how deep, press Start. Everything else is already set.</p>
        </header>
        {running ? (
          <Callout tone="warn" className="mb-4" title="A run is already going" action={<Button asChild size="sm" variant="secondary"><Link href={`/runs/${running.id}`}>Watch it</Link></Button>}>
            {runTitle(running.id)} is still working. One run at a time keeps the browsers (and your budget) sane.
          </Callout>
        ) : null}

        <div className="space-y-4">
          <Card className="space-y-4 p-5">
            <div className="grid gap-4 md:grid-cols-2">
              <Field label="Project">
                <Select aria-label="Project" value={project?.id ?? ""} onChange={(e) => setPid(e.target.value)}>
                  {(projects ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </Select>
              </Field>
              {kind === "pr" ? (
                <Field label="Repository" hint="A git folder on this computer. Empty means the folder Tripwire runs in." error={brError}>
                  <Input aria-label="Repository folder" value={repoValue} onChange={(e) => setRepo(e.target.value)} placeholder="D:\code\my-app" className="font-mono text-[13px]" spellCheck={false} />
                </Field>
              ) : (
                <Field label="Target" hint={targetEnv ? `${targetEnv} environment` : undefined}>
                  {project && project.targets.length > 1 ? (
                    <Select aria-label="Target" value={target} onChange={(e) => setTarget(e.target.value)} className="font-mono text-[13px]">
                      {project.targets.map((t) => <option key={t.url} value={t.url}>{t.url}</option>)}
                    </Select>
                  ) : <Input aria-label="Target" value={target} readOnly className="font-mono text-[13px]" aria-readonly />}
                </Field>
              )}
            </div>
            {kind === "pr" ? (
              <>
                <div className="grid gap-4 md:grid-cols-2">
                  <Field label="Base branch" hint="What the change goes into.">
                    <Select aria-label="Base branch" value={base} onChange={(e) => setBase(e.target.value)} disabled={!branchOk} className="font-mono text-[13px]">
                      {!branchOk ? <option value="">{brError ? "No branches" : "Loading branches"}</option> : null}
                      {(br?.branches ?? []).map((b) => <option key={b.name} value={b.name}>{b.name}</option>)}
                    </Select>
                  </Field>
                  <Field label="Head branch" hint={br?.branches.find((b) => b.name === head)?.subject ? `Last commit: ${br.branches.find((b) => b.name === head)!.subject}` : "The branch with the change."}>
                    <Select aria-label="Head branch" value={head} onChange={(e) => setHead(e.target.value)} disabled={!branchOk} className="font-mono text-[13px]">
                      {!branchOk ? <option value="">{brError ? "No branches" : "Loading branches"}</option> : null}
                      {(br?.branches ?? []).map((b) => <option key={b.name} value={b.name} disabled={b.name === base}>{b.name}{b.when ? ` · ${b.when}` : ""}</option>)}
                    </Select>
                  </Field>
                </div>
                <Field label="Title" hint="Optional. Shows on the report and the PR comment.">
                  <Input aria-label="Run title" value={prTitle} maxLength={300} onChange={(e) => setPrTitle(e.target.value)} placeholder={br?.branches.find((b) => b.name === head)?.subject ?? "Tidy booking creation"} />
                </Field>
                <p className="flex items-start gap-2 text-[12.5px] text-muted-foreground"><GitBranch className="mt-0.5 size-3.5 shrink-0" /><span>Tripwire starts both branches on this computer with <span className="font-mono">local.start</span> from your config (or uses the preview URL), tests the head, and checks every bug again on the base.</span></p>
              </>
            ) : null}
            {kind !== "pr" && targetEnv === "production" ? <Callout tone="warn" title="Production target">The team stays read-only here: it looks, it never buys, deletes or exploits.</Callout> : null}
          </Card>


          <div className="tw-stagger grid gap-3 sm:grid-cols-2">
            {([
              { id: "smoke", title: "Quick check", body: "A few minutes. Makes sure the main paths still work.", icon: Zap, color: "lime" },
              { id: "full", title: "Full test", body: "The whole team goes in. Finds the most bugs.", icon: Users, color: "violet" },
            ] as const).map((k) => {
              const on = kind === k.id;
              return (
                <motion.button key={k.id} type="button" aria-pressed={on} onClick={() => setKind(k.id)}
                  whileHover={reduce ? undefined : { y: -4 }} whileTap={reduce ? undefined : { scale: 0.97 }} transition={{ type: "spring", stiffness: 320, damping: 18 }}
                  className={cn("relative flex items-start gap-3.5 overflow-hidden rounded-[22px] border p-5 text-left transition-colors duration-500", on ? "border-transparent text-ink" : "border-border bg-card hover:border-input")}
                  style={on ? { background: `var(--v-${k.color})` } : undefined}>
                  <span className={cn("grid size-11 shrink-0 place-items-center rounded-[14px]", on ? "bg-ink" : "bg-secondary")} style={{ color: `var(--v-${k.color})` }}><k.icon className="size-5" /></span>
                  <span className="min-w-0">
                    <span className="block font-display text-[19px] font-semibold leading-tight">{k.title}</span>
                    <span className={cn("mt-1 block text-[13.5px] leading-snug", on ? "text-ink/75" : "text-muted-foreground")}>{k.body}</span>
                  </span>
                  {on ? <motion.span initial={reduce ? false : { scale: 0, rotate: -90 }} animate={{ scale: 1, rotate: 0 }} transition={{ type: "spring", stiffness: 420, damping: 13 }} className="absolute right-4 top-4 grid size-7 place-items-center rounded-full bg-ink text-white"><Check className="size-3.5" strokeWidth={3.2} /></motion.span> : null}
                </motion.button>
              );
            })}
          </div>

          {!mainKind || moreKinds ? (
            <Card className="space-y-3 p-5">
              <Segmented ariaLabel="Other kinds of run" value={kind} onChange={setKind} options={[
                { id: "regression", label: "Replay saved cases" },
                { id: "pr", label: "Branch or PR" },
                { id: "crowd", label: "User crowd" },
              ]} />
              {!mainKind ? <p className="text-[13px] text-muted-foreground">{KIND_COPY[kind]}</p> : <p className="text-[13px] text-muted-foreground">Three special runs. Pick one, or leave it and use the two above.</p>}
            {kind === "crowd" ? (
              <div className="grid gap-3 md:grid-cols-[120px_minmax(0,1fr)_140px]">
                <Field label="Users" hint="2 to 50."><Input type="number" min={2} max={50} value={crowdUsers} onChange={(e) => setCrowdUsers(e.target.value)} aria-label="Crowd users" /></Field>
                <Field label="Goal" hint="Plain words, or a goal named in crowd.goals. Empty uses the project's first."><Input value={crowdGoal} onChange={(e) => setCrowdGoal(e.target.value)} placeholder="book a court and pay" aria-label="Crowd goal" /></Field>
                <Field label="Seed" hint="Same seed, same personas."><Input value={crowdSeed} onChange={(e) => setCrowdSeed(e.target.value)} placeholder="random" spellCheck={false} className="font-mono text-[12.5px]" aria-label="Crowd seed" /></Field>
              </div>
            ) : null}
            {kind === "regression" ? (
              cases?.length ? (
                <div className="space-y-2 rounded-[12px] border border-border p-3">
                  <div className="flex items-center justify-between text-[12.5px] text-muted-foreground">
                    <span>{caseIds.length} of {cases.length} saved cases</span>
                    <button type="button" className="hover:text-foreground" onClick={() => setPicked(caseIds.length === cases.length ? [] : cases.map((c) => c.id))}>{caseIds.length === cases.length ? "Clear" : "Pick all"}</button>
                  </div>
                  {cases.map((c) => (
                    <Checkbox key={c.id} checked={caseIds.includes(c.id)} onChange={(v) => setPicked(v ? [...caseIds, c.id] : caseIds.filter((x) => x !== c.id))}
                      label={c.journey ?? c.name} description={`${c.steps.length} steps${c.lastResult ? ` · last: ${c.lastResult}` : ""}`} />
                  ))}
                </div>
              ) : <Callout tone="info" title="No saved cases yet">Agents save a regression case after a journey passes. Run a full test first.</Callout>
            ) : null}
            </Card>
          ) : null}

          {error ? <Callout tone="error" title="The run did not start">{error}</Callout> : null}
          {problems.length && !running ? <ul className="space-y-1 text-center text-[13px] text-review">{problems.map((p) => <li key={p}>{p}</li>)}</ul> : null}
          <Tip content={problems.length ? problems[0] : undefined}>
            <span className="block">
              <SpringButton burst size="lg" className="h-14 w-full text-[17px]" disabled={starting || !!problems.length} onClick={() => void start()}>
                <Play className="fill-current" /> {starting ? "Calling the team" : "Start"}
              </SpringButton>
            </span>
          </Tip>

          <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[13px] text-muted-foreground">
            <span>{summary}</span>
            <button type="button" onClick={() => setAdvanced((a) => !a)} aria-expanded={advanced} className="inline-flex items-center gap-1 font-semibold text-foreground underline-offset-4 hover:underline">
              <SlidersHorizontal className="size-3.5" /> {advanced ? "Hide options" : "Change"}
            </button>
            {mainKind && !moreKinds ? <button type="button" onClick={() => setMoreKinds(true)} className="font-semibold text-foreground underline-offset-4 hover:underline">Other kinds of run</button> : null}
          </div>

          <AnimatePresence initial={false}>
            {advanced ? (
              <motion.div key="opts" className="space-y-4 overflow-hidden" initial={reduce ? { opacity: 0 } : { opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={reduce ? { opacity: 0 } : { opacity: 0, height: 0 }} transition={{ type: "spring", stiffness: 240, damping: 28 }}>
                <p className="pt-2 text-center text-[12.5px] text-muted-foreground">These apply to this run only. Set your usual choices once in <Link href="/settings" className="font-semibold text-foreground underline-offset-4 hover:underline">Settings</Link>.</p>
          <Card className="space-y-3 p-5">
            <SubHead right={`${browsers.length} picked`}>Browsers</SubHead>
            <div className="flex flex-wrap gap-2">
              {BROWSERS.map((b) => {
                const on = browsers.includes(b.id);
                const missing = eng ? !eng.engines[b.id] : false;
                return (
                  <button key={b.id} type="button" aria-pressed={on} disabled={missing}
                    onClick={() => setBrowsers(on ? browsers.filter((x) => x !== b.id) : [...browsers, b.id])}
                    className={cn("group inline-flex h-11 items-center gap-2.5 rounded-[12px] border px-3.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-45",
                      on ? "border-primary/60 bg-primary/10" : "border-border hover:border-input hover:bg-accent/40")}>
                    <span className={cn("grid size-4 place-items-center rounded-[5px] border transition-colors", on ? "border-primary bg-primary text-primary-foreground" : "border-input")}>{on ? <Check className="size-3" strokeWidth={3} /> : null}</span>
                    <span className="leading-tight"><span className="block text-[13px] font-medium">{b.label}</span><span className="block text-[11.5px] text-muted-foreground">{missing ? "not installed" : b.hint}</span></span>
                  </button>
                );
              })}
            </div>
            {eng?.install ? <p className="text-[12.5px] text-muted-foreground">Install the missing ones with <Kbd>{eng.install}</Kbd></p> : null}
          </Card>

          <Card className="space-y-4 p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <SubHead className="mb-0.5"><span className="inline-flex items-center gap-1.5"><Cpu className="size-4" /> Models</span></SubHead>
                <p className="text-[12.5px] text-muted-foreground">{free ? "Every agent runs on Ollama on this computer. No keys, no bill, nothing leaves the machine." : "Pick a brain per role, or leave Default to use Settings."}</p>
              </div>
              <SmearToggle checked={free} onChange={setFree} label={<span className="inline-flex items-center gap-1.5 text-[13px] font-medium"><Leaf className="size-3.5 text-pass" /> Free mode</span>} />
            </div>
            <AnimatePresence initial={false} mode="wait">
              {free ? (
                <motion.div key="free" initial={reduce ? { opacity: 0 } : { opacity: 0, height: 0 }} animate={reduce ? { opacity: 1 } : { opacity: 1, height: "auto" }} exit={reduce ? { opacity: 0 } : { opacity: 0, height: 0 }} transition={{ duration: 0.2 }} className="overflow-hidden">
                  {prov?.ollama ? (
                    prov.ollama.reachable ? (
                      <Callout tone="success" title={`Ollama is up at ${prov.ollama.url}`}>
                        {prov.ollama.models.length ? <>Models here: <span className="font-mono text-[12.5px]">{prov.ollama.models.join(", ")}</span>. Local models are slower and find less than the big ones, but they cost nothing.</> : "No models pulled yet. Run: ollama pull qwen3:4b"}
                      </Callout>
                    ) : <Callout tone="error" title="Ollama is not reachable">{prov.ollama.error}</Callout>
                  ) : <Skeleton className="h-14" />}
                </motion.div>
              ) : (
                <motion.div key="paid" initial={reduce ? { opacity: 0 } : { opacity: 0, height: 0 }} animate={reduce ? { opacity: 1 } : { opacity: 1, height: "auto" }} exit={reduce ? { opacity: 0 } : { opacity: 0, height: 0 }} transition={{ duration: 0.2 }} className="overflow-hidden">
                  {prov && !anyKey ? <Callout tone="warn" className="mb-3" title="No API keys yet" action={<Button asChild size="sm" variant="secondary"><Link href="/settings">Settings</Link></Button>}>Add one in Settings, or flip on Free mode to run on Ollama.</Callout> : null}
                  <div className="grid gap-3 md:grid-cols-2">
                    {ROLES.map((r) => (
                      <Field key={r.id} label={r.label} hint={r.hint}>
                        <Select aria-label={`${r.label} model`} value={models[r.id] ?? ""} onChange={(e) => setModels((m) => ({ ...m, [r.id]: e.target.value }))} className="font-mono text-[12.5px]">
                          <option value="">{prov?.models?.[r.id] ? `Default (${prov.models[r.id]})` : "Default"}</option>
                          {options.map(([g, list]) => (
                            <optgroup key={g} label={g}>{list.map((o) => <option key={o.value} value={o.value} disabled={o.disabled}>{o.label}</option>)}</optgroup>
                          ))}
                        </Select>
                      </Field>
                    ))}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </Card>

          <Card className="space-y-4 p-5">
            <SubHead><span className="inline-flex items-center gap-1.5"><Wallet className="size-4" /> Budget and team</span></SubHead>
            <div className="flex flex-wrap items-end gap-3">
              <Field label="Budget cap (USD)" hint="The run wraps itself up before it goes over." className="w-[200px]">
                <Input aria-label="Budget cap in US dollars" type="number" inputMode="decimal" min={0.05} max={100} step={0.05} value={budget === "" ? String(budgetValue) : budget} onChange={(e) => setBudget(e.target.value)} />
              </Field>
              <div className="flex flex-wrap gap-1.5 pb-6">
                {[0.5, 1, 2, 5].map((v) => (
                  <button key={v} type="button" onClick={() => setBudget(String(v))} aria-pressed={budgetValue === v}
                    className={cn("h-8 rounded-full border px-3 text-[12.5px] tabular transition-colors", budgetValue === v ? "border-primary/60 bg-primary/12 text-accent-text" : "border-border text-muted-foreground hover:text-foreground")}>{money(v)}</button>
                ))}
              </div>
            </div>
            {true ? (
              <div className="grid gap-3 md:grid-cols-2">
                <Field label="Agents at once" hint={`1 to 8. Default ${defaults?.concurrency ?? 4}.`}>
                  <Input aria-label="Agents at once" type="number" min={1} max={8} step={1} value={concurrency} placeholder={String(defaults?.concurrency ?? 4)} onChange={(e) => setConcurrency(e.target.value)} />
                </Field>
                <Field label="Most agents in the run" hint={`1 to 40. Default ${defaults?.maxAgents ?? 25}.`}>
                  <Input aria-label="Team size cap" type="number" min={1} max={40} step={1} value={maxAgents} placeholder={String(defaults?.maxAgents ?? 25)} onChange={(e) => setMaxAgents(e.target.value)} />
                </Field>
              </div>
            ) : null}
          </Card>

          <Card className="space-y-4 p-5">
            {kind === "full" || kind === "smoke" || kind === "regression" ? (
              <Field label="Challenge round" hint="Before a bug counts, a Skeptic attacks it, a Defender answers with fresh evidence and a Reviewer judges.">
                <Select aria-label="Challenge round" value={challenge} onChange={(e) => setChallenge(e.target.value as typeof challenge)}>
                  <option value="">{usualChallenge ? `Your usual (${{ serious: "Critical and High bugs", all: "every bug", off: "off" }[usualChallenge]})` : "Project setting (Critical and High by default)"}</option>
                  <option value="serious">Critical and High bugs</option>
                  <option value="all">Every bug</option>
                  <option value="off">Off: single review</option>
                </Select>
              </Field>
            ) : null}
            <Field label="Notes for the Lead" hint="Optional. Anything the team should know: a feature that just shipped, a page to skip, a hunch.">
              <Textarea aria-label="Notes for the Lead" rows={3} maxLength={4000} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="The refund logic changed this week. Lean on cancellations." />
            </Field>
          </Card>
              </motion.div>
            ) : null}
          </AnimatePresence>
        </div>
      </div>
    </Page>
  );
}

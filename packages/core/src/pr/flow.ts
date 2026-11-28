// The PR run, in two halves so both modes share it:
//   preparePr: read the change, start the builds, make the run folder and the change plan.
//   finishPr:  verdict from the board (Claude Code mode), report, PR comment, stop the builds.
// App mode runs the team in between (runPr). In Claude Code mode the session is the Lead.
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { TripwireConfig } from "../config.ts";
import { boardState, newRun } from "../board.ts";
import { listCases } from "../cases.ts";
import { buildReport } from "../reporting.ts";
import { AGENT_TYPES, Team, type TeamOptions } from "../team.ts";
import { changedLines, isRepo, resolveRef } from "./git.ts";
import { findCodeMap, pagesForChange } from "../codegraph.ts";
import { ChangeImpactOutput, fallbackPlan, fixedPlan, planFromImpact, prVerdict, readChange, saveChange, summarizeChange, type ChangePlan, type ChangeSummary, type PrInfo } from "./change.ts";
import { prepareBuilds, stopBuilds, type PrBuilds } from "./build.ts";
import { renderPrComment, checkRunOutput, prResult, type CommentLinks } from "./comment.ts";

export interface PrStart {
  root: string; cfg: TripwireConfig;
  /** The git repository holding both refs (default: the project root). */
  repo?: string;
  /** Branch names (shown everywhere). */
  base: string; head: string;
  /** Exact commits, when the API or event gave them (local branch names may differ). */
  baseSha?: string; headSha?: string;
  number?: number; title?: string; url?: string; body?: string; author?: string; repository?: string;
  /** Skip building: test these URLs (each must be an allowed target). */
  headUrl?: string; baseUrl?: string;
  /** In CI the checkout is the head; build it where it is. */
  headCheckout?: string;
  findPreview?: (sha: string, ref: string) => Promise<string | null>;
  mode: "app" | "claude-code";
  onStep?: (msg: string) => void;
  /** Called as soon as the run folder exists (before the builds), with its path. */
  onRunDir?: (dir: string) => void;
  /** Extra fields for run.json (the dashboard's project id). */
  meta?: Record<string, unknown>;
}

export interface Prepared { dir: string; runId: string; info: PrInfo; summary: ChangeSummary; plan: ChangePlan | null; builds: PrBuilds }

const readRun = (dir: string) => JSON.parse(readFileSync(join(dir, "run.json"), "utf8")) as Record<string, any>;
const writeRun = (dir: string, patch: Record<string, unknown>) => writeFileSync(join(dir, "run.json"), JSON.stringify({ ...readRun(dir), ...patch }, null, 2));

export function planContext(root: string, cfg: TripwireConfig, url: string) {
  return { url, criticalFlows: cfg.criticalFlows ?? [], cases: listCases(root, cfg.name), knownTypes: Object.keys(AGENT_TYPES) };
}

/** The project's CodeGraph map, when it has one: which pages the changed code files reach. Never fails the run. */
async function codeMapFor(repo: string, summary: ChangeSummary, onStep?: (msg: string) => void) {
  const code = summary.files.filter((f) => f.class === "code" && f.status !== "deleted").map((f) => f.path);
  if (!code.length) return undefined;
  try {
    if (!findCodeMap(repo)) return undefined;
    // Changed line ranges only match the map when the folder is checked out at the head of the change.
    const at = await resolveRef(repo, "HEAD").catch(() => "");
    const lines = at === summary.headSha ? await changedLines(repo, summary.baseSha, summary.headSha, code).catch(() => undefined) : undefined;
    const report = pagesForChange(repo, code, { lines });
    if (!report) return undefined;
    if (at && at !== summary.headSha) report.notes.push(`The map is of the folder as it is checked out (${at.slice(0, 7)}), not the head of this change (${summary.headSha.slice(0, 7)}), so code that only exists on the head is missing from it.`);
    onStep?.(`${report.engine}: the change reaches ${report.routes.length} page${report.routes.length === 1 ? "" : "s"} or endpoint${report.routes.length === 1 ? "" : "s"}`);
    return report;
  } catch (e) {
    onStep?.(`CodeGraph map not used: ${(e as Error).message}`);
    return undefined;
  }
}

export async function preparePr(i: PrStart): Promise<Prepared> {
  const repo = resolve(i.repo ?? i.root);
  if (!(await isRepo(repo))) throw new Error(`${repo} is not a git repository. Pass --repo with the folder that holds both branches.`);
  i.onStep?.(`reading ${i.base}...${i.head}`);
  const summary = { ...(await summarizeChange(repo, i.baseSha ?? i.base, i.headSha ?? i.head)), base: i.base, head: i.head };
  summary.codeMap = await codeMapFor(repo, summary, i.onStep);
  const partial = { number: i.number, title: i.title ?? summary.headTitle, url: i.url, body: i.body, author: i.author, repository: i.repository, base: i.base, head: i.head, baseSha: summary.baseSha, headSha: summary.headSha };
  const dir = newRun(i.root, { ...i.meta, project: i.cfg.name, mode: i.mode, kind: "pr", target: i.headUrl ?? "(building)", prNumber: i.number, baseRef: i.base, headRef: i.head, pr: { ...partial, headUrl: "" } });
  const runId = dir.split(/[\\/]/).pop()!;
  i.onRunDir?.(dir);
  let builds: PrBuilds;
  try {
    builds = await prepareBuilds({
      root: i.root, repo, runDir: dir, runId, cfg: i.cfg,
      head: { ref: i.head, sha: summary.headSha }, base: { ref: i.base, sha: summary.baseSha },
      headUrl: i.headUrl, baseUrl: i.baseUrl, headCheckout: i.headCheckout, findPreview: i.findPreview, onStep: i.onStep,
    });
  } catch (e) {
    writeRun(dir, { status: "failed", endedAt: new Date().toISOString(), verdict: "INCOMPLETE", error: (e as Error).message });
    throw e;
  }
  const head = builds.sides.find((s) => s.role === "head")!;
  const base = builds.sides.find((s) => s.role === "base");
  const info: PrInfo = { ...partial, headUrl: head.url, baseUrl: base?.url };
  const env = i.cfg.targets.find((t) => { try { return new URL(t.url).origin === head.url; } catch { return false; } })?.env ?? "preview";
  writeRun(dir, { target: head.url, env, pr: info });
  const plan = fixedPlan(summary, planContext(i.root, i.cfg, head.url));
  saveChange(dir, { summary, plan, status: plan ? "planned" : "needs-change-impact" });
  return { dir, runId, info, summary, plan, builds };
}

/** Claude Code mode: the Change Impact sub-agent's JSON becomes the plan (Smoke and Regression added in code). */
export function savePlanFromImpact(dir: string, root: string, cfg: TripwireConfig, raw: unknown) {
  const rec = readChange(dir);
  if (!rec) throw new Error("This run has no change-impact.json. Start it with `tripwire pr prepare`.");
  const impact = ChangeImpactOutput.parse(raw);
  const run = readRun(dir);
  const plan = planFromImpact(rec.summary, impact, planContext(root, cfg, run.target));
  saveChange(dir, { summary: rec.summary, plan, impact, status: "planned" });
  return plan;
}

/** Claude Code mode: Change Impact gave nothing usable, so every critical flow is in scope (same rule as App mode). */
export function saveFallbackPlan(dir: string, root: string, cfg: TripwireConfig, why = "The Change Impact agent did not return a usable plan.") {
  const rec = readChange(dir);
  if (!rec) throw new Error("This run has no change-impact.json. Start it with `tripwire pr prepare`.");
  const run = readRun(dir);
  const plan = fallbackPlan(rec.summary, planContext(root, cfg, run.target), why);
  saveChange(dir, { summary: rec.summary, plan, status: "planned" });
  return plan;
}

export interface FinishOptions {
  /** Claude Code mode: the Lead finished (false marks the run INCOMPLETE unless a FAIL is proven). */
  finished?: boolean;
  /** Claude Code mode: the Lead's own verdict, noted when Tripwire's rules disagree. */
  leadVerdict?: string;
  pdf?: boolean; clips?: boolean;
  links?: CommentLinks;
  /** Keep the builds running (for a look around afterwards). */
  keepBuilds?: boolean;
}

/** Claude Code mode: verdict in code from the board, then the report. App mode's Team does this itself. */
export async function compileModeA(dir: string, opts: FinishOptions = {}) {
  const v = prVerdict(boardState(dir), { finished: opts.finished !== false });
  const notes = [...v.notes];
  if (opts.leadVerdict && opts.leadVerdict.toUpperCase() !== v.verdict) notes.unshift(`Verdict set to ${v.verdict} by Tripwire's rules (the Lead said ${opts.leadVerdict}): ${v.reason}`);
  writeRun(dir, { verdict: v.verdict, verdictNotes: notes, endedAt: new Date().toISOString() });
  const built = await buildReport(dir, { pdf: opts.pdf !== false, clips: opts.clips !== false });
  writeRun(dir, { status: "finished" });
  return { verdict: v.verdict, notes, built };
}

/** The PR comment and check text, written to the run folder; then the builds stop. */
export async function finishPr(dir: string, opts: FinishOptions = {}) {
  const comment = renderPrComment(dir, opts.links);
  writeFileSync(join(dir, "pr-comment.md"), comment);
  const check = checkRunOutput(dir, opts.links);
  const result = prResult(dir);
  writeFileSync(join(dir, "pr-result.json"), JSON.stringify({ verdict: result.verdict, reason: result.reason, notes: result.notes, newBugs: result.fresh.map((b) => ({ id: b.id, severity: b.severity, title: b.title })), alreadyOnBase: result.onBase.map((b) => ({ id: b.id, severity: b.severity, title: b.title })), check: { conclusion: check.conclusion, title: check.title } }, null, 2));
  const stopped = opts.keepBuilds ? { stopped: 0, removed: 0 } : await stopBuilds(dir);
  return { verdict: result.verdict, comment, commentFile: join(dir, "pr-comment.md"), check, stopped };
}

/** App mode, start to end: builds, Change Impact (when code cannot plan it), the team, report, comment. */
export async function runPr(i: PrStart, team: Omit<TeamOptions, "root" | "cfg" | "pr" | "runDir" | "kind">, opts: FinishOptions & { onTeam?: (t: Team) => void; onPrepared?: (p: Prepared) => void } = {}) {
  const prep = await preparePr({ ...i, mode: "app" });
  opts.onPrepared?.(prep);
  try {
    const t = new Team({ ...team, root: i.root, cfg: i.cfg, kind: "pr", runDir: prep.dir, pr: { info: prep.info, repo: resolve(i.repo ?? i.root), summary: prep.summary, plan: prep.plan } });
    opts.onTeam?.(t);
    const compiled = await t.start();
    const done = await finishPr(prep.dir, opts);
    return { ...done, dir: prep.dir, compiled, plan: t.prPlan ?? null };
  } finally {
    if (!opts.keepBuilds) await stopBuilds(prep.dir);
  }
}

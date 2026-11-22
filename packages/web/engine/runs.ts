// Runs: the run folders in tripwire-runs/ are the source of truth (both modes write them).
// The dashboard lists and reads them, and starts App-mode runs in this process with the
// same Team the CLI uses. Stop fires the run's kill switch, which aborts every model call
// and closes every browser.
import { appendFileSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { z } from "zod";
import {
  Team, boardState, checkUrl, configuredProviders, costOf, createProvider, listCases, parseModel, readClips, resolveModels,
  preparePr, finishPr, stopBuilds, git, isRepo, prResult, readChange, localUrl, prPorts,
  DEFAULT_MODELS, linksFor, type ModelPlan, type ModelSpec, type TripwireConfig,
} from "@tripwire/core";
import { agentCards, challengePolicy, challengeState, challengeSummary, readCrowd } from "@tripwire/core";
import { db } from "./db.ts";
import { HttpError, ROOT, RUNS_DIR, RUN_ID, runDir } from "./paths.ts";
import { getProject, projectConfig } from "./projects.ts";
import { getJson, ollamaModels } from "./settings.ts";

interface Active { id: string; team?: Team; projectId: string; startedAt: string; stopping?: string; done?: boolean }
const active = new Map<string, Active>();

const readJson = <T>(file: string): T | undefined => {
  try { return JSON.parse(readFileSync(file, "utf8")) as T; } catch { return undefined; }
};
const lines = (file: string) => (existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean) : []);
const parseLines = (file: string) => lines(file).flatMap((l) => { try { return [JSON.parse(l) as Record<string, unknown>]; } catch { return []; } });

/** Newest change to anything the run writes as it goes. */
function lastActivity(dir: string) {
  let t = 0;
  for (const f of ["events.jsonl", "board.jsonl", "steps.jsonl", "run.json"]) {
    try { t = Math.max(t, statSync(join(dir, f)).mtimeMs); } catch {}
  }
  return t;
}

export type RunStatus = "running" | "finished" | "stopped" | "interrupted" | "idle";

/**
 * A run marked running is only really running if this server is driving it, or something
 * (the CLI, a Claude Code session) wrote to its folder in the last few minutes.
 */
function liveStatus(id: string, meta: Record<string, unknown>, dir: string): RunStatus {
  const s = String(meta.status ?? "running");
  if (s !== "running") return s === "stopped" ? "stopped" : "finished";
  if (active.has(id) && !active.get(id)!.done) return "running";
  const quiet = Date.now() - lastActivity(dir);
  if (quiet < 3 * 60_000) return "running";
  return meta.mode === "app" ? "interrupted" : "idle";
}

/** Cost so far: each llm event carries the agent's running total. */
function costFromEvents(events: Record<string, unknown>[]) {
  const per = new Map<string, number>();
  let tokens = 0;
  for (const e of events) if (e.type === "llm") { per.set(String(e.agentId), Number(e.costUsd ?? 0)); tokens += Number(e.inputTokens ?? 0) + Number(e.outputTokens ?? 0); }
  let usd = 0;
  for (const v of per.values()) usd += v;
  return { usd: Number(usd.toFixed(4)), tokens };
}

export function summarize(id: string) {
  const dir = runDir(id);
  const meta = readJson<Record<string, unknown>>(join(dir, "run.json")) ?? { id };
  const board = boardState(dir).filter((e) => !e.duplicateOf);
  const evText = existsSync(join(dir, "events.jsonl")) ? readFileSync(join(dir, "events.jsonl"), "utf8") : "";
  const status = liveStatus(id, meta, dir);
  const cost = meta.cost as { totalUsd?: number; totalTokens?: number; budgetUsd?: number } | undefined;
  const live = !cost && evText ? costFromEvents(evText.split("\n").filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } })) : undefined;
  const sev = (s: string) => board.filter((e) => e.type === "bug" && e.severity === s).length;
  return {
    id, status,
    mode: meta.mode === "app" ? "app" : "claude-code",
    project: String(meta.project ?? ""), projectId: (meta.projectId as string | undefined) ?? null,
    kind: String(meta.kind ?? "full"), target: (meta.target as string | undefined) ?? null,
    verdict: (meta.verdict as string | undefined) ?? null,
    startedAt: (meta.startedAt as string | undefined) ?? null, endedAt: (meta.endedAt as string | undefined) ?? null,
    costUsd: cost?.totalUsd ?? live?.usd ?? null, tokens: cost?.totalTokens ?? live?.tokens ?? null,
    budgetUsd: cost?.budgetUsd ?? (meta.budgetUsd as number | undefined) ?? null,
    agents: evText ? (evText.match(/"type":"agent\.spawn"/g) ?? []).length : new Set(board.map((e) => e.agent)).size,
    findings: { bugs: board.filter((e) => e.type === "bug").length, needsReview: board.filter((e) => e.type === "needs_review").length, observations: board.filter((e) => e.type === "observation").length },
    severity: { Critical: sev("Critical"), High: sev("High"), Medium: sev("Medium"), Low: sev("Low") },
    hasEvents: !!evText, hasReport: existsSync(join(dir, "report.md")) || existsSync(join(dir, "report.html")),
    prNumber: (meta.prNumber as number | undefined) ?? (meta.pr as { number?: number } | undefined)?.number ?? null,
    pr: prSummary(dir, meta),
    stoppable: active.has(id) && !active.get(id)!.done,
  };
}

/** Branches, builds and the split between new bugs and bugs already on the base branch. */
function prSummary(dir: string, meta: Record<string, unknown>) {
  const pr = meta.pr as Record<string, any> | undefined;
  if (meta.kind !== "pr" || !pr) return null;
  const change = readChange(dir);
  let fresh = 0, onBase = 0;
  try { const r = prResult(dir); fresh = r.fresh.length; onBase = r.onBase.length; } catch {}
  const posted = readJson<{ posted?: { comment?: string; at?: string } }>(join(dir, "pr-result.json"))?.posted;
  return {
    number: pr.number ?? null, title: pr.title ?? null, url: pr.url ?? null, base: String(pr.base ?? ""), head: String(pr.head ?? ""),
    headSha: pr.headSha ?? null, headUrl: pr.headUrl || null, baseUrl: pr.baseUrl ?? null,
    files: change?.summary.files.length ?? null, additions: change?.summary.additions ?? null, deletions: change?.summary.deletions ?? null,
    changeKind: change?.summary.kind ?? null, risk: change?.plan?.risk ?? null, planSource: change?.plan?.source ?? null,
    planned: change?.plan?.agents.map((a) => a.type) ?? [],
    newBugs: fresh, alreadyOnBase: onBase,
    hasComment: existsSync(join(dir, "pr-comment.md")), posted: posted ? { comment: posted.comment ?? null, at: posted.at ?? null } : null,
  };
}

/** The PR comment Tripwire wrote for a run (to copy into GitHub by hand, or check what was posted). */
export function prComment(id: string) {
  const dir = runDir(id);
  const f = join(dir, "pr-comment.md");
  if (!existsSync(f)) throw new HttpError(404, "This run has no PR comment yet. It is written when a PR run finishes.");
  return { markdown: readFileSync(f, "utf8"), change: readChange(dir) };
}

/** Local branches of a repository folder, for the New Run form. */
export async function branches(repoArg?: string | null) {
  const repo = resolve(repoArg?.trim() || ROOT);
  if (!existsSync(repo)) throw new HttpError(400, `No folder at ${repo}`);
  if (!(await isRepo(repo))) throw new HttpError(400, `${repo} is not a git repository.`);
  const out = await git(repo, ["for-each-ref", "--sort=-committerdate", "--format=%(refname:short)\t%(committerdate:relative)\t%(subject)", "refs/heads"]);
  const list = out.split("\n").filter(Boolean).map((l) => { const [name, when, subject] = l.split("\t"); return { name, when, subject }; }).slice(0, 200);
  const current = (await git(repo, ["rev-parse", "--abbrev-ref", "HEAD"], { allowFail: true })).trim();
  const base = ["main", "master", "trunk", "develop"].find((b) => list.some((x) => x.name === b)) ?? list[0]?.name ?? null;
  return { repo, current: current && current !== "HEAD" ? current : null, base, branches: list };
}

export function listRuns() {
  if (!existsSync(RUNS_DIR)) return [];
  return readdirSync(RUNS_DIR).filter((n) => RUN_ID.test(n) && existsSync(join(RUNS_DIR, n, "run.json"))).sort().reverse().map(summarize);
}

function coverageRows(md: string) {
  const rows = md.split("\n").filter((l) => l.startsWith("|"));
  if (rows.length < 2) return { columns: [] as string[], rows: [] as { feature: string; cells: Record<string, string> }[] };
  const cells = (l: string) => l.split("|").slice(1, -1).map((c) => c.trim());
  const head = cells(rows[0]);
  const body = rows.slice(1).filter((r) => !/^\|\s*:?-+/.test(r)).map(cells);
  return { columns: head.slice(1), rows: body.map((r) => ({ feature: r[0], cells: Object.fromEntries(head.slice(1).map((h, i) => [h, r[i + 1] ?? "Not run"])) })) };
}

export async function runDetail(id: string) {
  const dir = runDir(id);
  if (!existsSync(join(dir, "run.json"))) throw new HttpError(404, "no such run");
  const meta = readJson<Record<string, unknown>>(join(dir, "run.json")) ?? {};
  const agentsDir = join(dir, "agents");
  const agents = existsSync(agentsDir)
    ? readdirSync(agentsDir).filter((f) => f.endsWith(".json")).map((f) => {
      const a = readJson<Record<string, any>>(join(agentsDir, f)) ?? {};
      return { id: a.id, type: a.type, tier: a.tier, model: a.model, status: a.status, scope: a.scope, stepBudget: a.stepBudget, stepsUsed: a.result?.stepsUsed, summary: a.result?.output?.summary, verdict: a.result?.output?.status, coverage: a.result?.output?.coverage, error: a.result?.error, startedAt: a.startedAt, endedAt: a.endedAt };
    })
    : [];
  const bugsDir = join(dir, "bugs");
  const feedback = await db().feedback.findMany({ where: { runId: id } }).catch(() => []);
  return {
    summary: summarize(id),
    meta: { ...meta, cost: undefined },
    cost: meta.cost ?? null,
    board: boardState(dir),
    agents,
    plan: readJson(join(dir, "plan.json")) ?? null,
    coverage: existsSync(join(dir, "coverage.md")) ? coverageRows(readFileSync(join(dir, "coverage.md"), "utf8")) : null,
    bugFiles: existsSync(bugsDir) ? readdirSync(bugsDir).filter((f) => f.endsWith(".md")).sort() : [],
    report: { md: existsSync(join(dir, "report.md")), html: existsSync(join(dir, "report.html")), pdf: existsSync(join(dir, "report.pdf")) },
    clips: readClips(dir),
    feedback: feedback.map((f) => ({ findingId: f.findingId, verdict: f.verdict, reason: f.reason, at: f.createdAt })),
    tickets: ticketsByFinding(dir),
    challenge: { policy: challengePolicy(dir), ...challengeSummary(dir, challengePolicy(dir)), rounds: Object.fromEntries([...challengeState(dir)].map(([fid, s]) => [fid, { phase: s.phase, survived: s.outcome?.survived ?? null, score: s.outcome?.total ?? null, reason: s.outcome?.reason ?? null, judgedBy: s.judgedBy ?? null, noAttacks: s.noAttacks ?? null, attacks: s.attacks }])) },
    crowd: readCrowd(dir),
    cards: Object.fromEntries([...agentCards(dir)].map(([aid, c]) => [aid, c.label])),
  };
}

/** Tickets filed for this run's findings (from any run of the project), by finding id. */
function ticketsByFinding(dir: string) {
  const board = boardState(dir);
  const links = linksFor(dir, board.map((f) => f.hash));
  const out: Record<string, { system: string; key: string; url: string | null }[]> = {};
  for (const f of board) {
    const l = links[f.hash];
    if (l?.length) out[f.id] = l.map((x) => ({ system: x.system, key: x.key, url: x.url && /^https?:\/\//.test(x.url) ? x.url : null }));
  }
  return out;
}

/** Everything needed to replay a run in the browser. */
export function timeline(id: string) {
  const dir = runDir(id);
  if (!existsSync(join(dir, "run.json"))) throw new HttpError(404, "no such run");
  return { meta: readJson(join(dir, "run.json")), events: parseLines(join(dir, "events.jsonl")), board: parseLines(join(dir, "board.jsonl")) };
}

export function readText(id: string, rel: "report.md" | "plan.md" | "coverage.md" | `bugs/${string}`) {
  const dir = runDir(id);
  if (rel.startsWith("bugs/") && !/^bugs\/F-\d{3,}\.md$/.test(rel)) throw new HttpError(404, "no such file");
  const f = join(dir, rel);
  return existsSync(f) ? readFileSync(f, "utf8") : null;
}

// ---------- starting and stopping ----------

const ModelStr = z.string().refine((s) => { try { parseModel(s); return true; } catch { return false; } }, "use provider:model, for example anthropic:claude-haiku-5-5");

export const StartInput = z.object({
  projectId: z.string().min(1),
  kind: z.enum(["full", "smoke", "regression", "pr", "crowd"]).default("full"),
  /** A user crowd: how many simulated users, the goal they chase and the seed that deals their personas. */
  crowd: z.object({ users: z.number().int().min(2).max(50), goal: z.string().max(200).optional(), seed: z.union([z.number().int(), z.string().max(40)]).optional() }).optional(),
  /** Which bugs must survive the challenge round before they count (default: the project's setting, else Critical and High). */
  challenge: z.enum(["serious", "all", "off"]).optional(),
  /** Branch or PR runs: the repository folder and the two branches. */
  pr: z.object({
    repo: z.string().max(1000).optional(),
    base: z.string().min(1).max(200),
    head: z.string().min(1).max(200),
    title: z.string().max(300).optional(),
  }).optional(),
  target: z.string().optional(),
  budgetUsd: z.number().min(0.05).max(100),
  concurrency: z.number().int().min(1).max(8).optional(),
  maxAgents: z.number().int().min(1).max(40).optional(),
  browsers: z.array(z.enum(["chromium", "firefox", "webkit"])).min(1).default(["chromium"]),
  models: z.object({ lead: ModelStr, strong: ModelStr, cheap: ModelStr, reviewer: ModelStr, fallback: ModelStr }).partial().optional(),
  freeMode: z.boolean().default(false),
  caseIds: z.array(z.string()).max(50).optional(),
  notes: z.string().max(4000).optional(),
});

async function pickModels(cfg: TripwireConfig, input: z.infer<typeof StartInput>): Promise<ModelPlan> {
  if (input.freeMode) {
    const o = await ollamaModels();
    if (!o.reachable) throw new HttpError(400, o.error ?? "Ollama is not reachable.");
    if (!o.models.length) throw new HttpError(400, `Ollama has no models yet. Run: ollama pull ${DEFAULT_MODELS.ollama.cheap}`);
    const has = (m: string) => o.models.some((x) => x === m || x === `${m}:latest`);
    const strong = has(DEFAULT_MODELS.ollama.strong) ? DEFAULT_MODELS.ollama.strong : o.models[0];
    const cheap = has(DEFAULT_MODELS.ollama.cheap) ? DEFAULT_MODELS.ollama.cheap : strong;
    const s: ModelSpec = { provider: "ollama", model: strong };
    return { lead: s, strong: s, reviewer: s, cheap: { provider: "ollama", model: cheap } };
  }
  const saved = await getJson<Record<string, string>>("models.defaults", {});
  const chosen = Object.fromEntries(Object.entries(input.models ?? {}).filter(([, v]) => v)) as Record<string, string>;
  const plan = resolveModels({ ...cfg, models: { ...(cfg.models ?? {}), ...saved, ...chosen } });
  const have = configuredProviders();
  const missing = [...new Set([plan.lead, plan.strong, plan.cheap, plan.reviewer].map((m) => m.provider).filter((p) => !have.includes(p)))];
  if (missing.length) throw new HttpError(400, `No API key for ${missing.join(", ")}. Add one in Settings, pick other models, or turn on Free mode.`);
  if (plan.fallback && !have.includes(plan.fallback.provider)) plan.fallback = undefined;
  return plan;
}

async function leadBrief(projectId: string, input: z.infer<typeof StartInput>, requirements: string | null) {
  const parts: string[] = [];
  parts.push(`Browsers chosen for this run: ${input.browsers.join(", ")}. Plan and assign only these.`);
  if (input.kind === "regression") {
    const cases = listCases(ROOT).filter((c) => !input.caseIds?.length || input.caseIds.includes(c.id));
    parts.push(cases.length
      ? `Re-run these saved regression cases (spawn regression agents for them; each re-saves its case with test.saveCase and lastResult passed or failed):\n${cases.map((c) => `- ${c.name}: ${c.steps.join(" > ")}`).join("\n")}`
      : "No saved regression cases were found: say so in the summary and run a smoke pass instead.");
  }
  const notABug = await db().feedback.findMany({ where: { verdict: "not_a_bug", run: { projectId } }, orderBy: { createdAt: "desc" }, take: 15 }).catch(() => []);
  if (notABug.length) {
    const titles = new Map<string, string>();
    for (const f of notABug) {
      const e = boardState(runDir(f.runId)).find((x) => x.id === f.findingId);
      if (e) titles.set(`${f.runId}/${f.findingId}`, `${e.title}${e.page ? ` (${e.page})` : ""}${f.reason ? `: ${f.reason}` : ""}`);
    }
    if (titles.size) parts.push(`The team marked these as not a bug in earlier runs. Do not file them again unless the behavior changed:\n${[...titles.values()].map((t) => `- ${t}`).join("\n")}`);
  }
  if (requirements) parts.push(`Requirements from the project (use them to judge expected behavior):\n${requirements.slice(0, 8000)}`);
  if (input.notes) parts.push(`Notes from the person who started the run:\n${input.notes}`);
  return parts.join("\n\n");
}

export async function startRun(raw: unknown) {
  const input = StartInput.parse(raw);
  const busy = [...active.values()].find((a) => !a.done);
  if (busy) throw new HttpError(409, `Run ${busy.id} is still going. Stop it or let it finish first.`);
  const project = await getProject(input.projectId);
  const cfg = await projectConfig(project);
  if (input.kind === "pr") return startPrRun(input, project, cfg);
  const target = input.target ?? cfg.targets[0].url;
  const allowed = checkUrl(target, cfg);
  if (!allowed.allowed) throw new HttpError(400, allowed.reason);
  const models = await pickModels(cfg, input);
  const brief = await leadBrief(project.id, input, project.requirements);
  const team = new Team({
    root: ROOT, cfg, target, kind: input.kind, budgetUsd: input.budgetUsd,
    concurrency: input.concurrency, maxAgents: input.maxAgents, models, brief, challenge: input.challenge,
    meta: { projectId: project.id, startedFrom: "dashboard", browsers: input.browsers, freeMode: input.freeMode, budgetUsd: input.budgetUsd },
  });
  const id = team.run.id;
  const rec: Active = { id, team, projectId: project.id, startedAt: new Date().toISOString() };
  active.set(id, rec);
  await db().run.upsert({
    where: { id },
    create: { id, projectId: project.id, kind: input.kind, mode: "app", status: "running", budget: input.budgetUsd },
    update: { status: "running" },
  });
  const going = input.kind === "crowd"
    ? team.startCrowd({ users: input.crowd?.users ?? cfg.crowd?.users ?? 8, goal: input.crowd?.goal?.trim() || undefined, seed: input.crowd?.seed === "" ? undefined : input.crowd?.seed })
    : team.start();
  void going
    .then(async (res) => {
      await db().run.update({ where: { id }, data: { status: team.run.kill.killed ? "stopped" : "finished", verdict: res.verdict, costUsd: res.cost.totalUsd, tokensUsed: res.cost.totalTokens, endedAt: new Date() } }).catch(() => {});
    })
    .catch(async (e: Error) => {
      team.emit({ type: "run.error", error: e.message.slice(0, 500) });
      await db().run.update({ where: { id }, data: { status: "failed", endedAt: new Date() } }).catch(() => {});
    })
    .finally(() => { rec.done = true; });
  return { id, models };
}

/**
 * Branch or PR run: read the change, start the head and base builds, plan from the diff, then the
 * team. Answers as soon as the run folder exists; the builds and the team carry on in the background.
 */
async function startPrRun(input: z.infer<typeof StartInput>, project: Awaited<ReturnType<typeof getProject>>, cfg: TripwireConfig) {
  if (!input.pr) throw new HttpError(400, "A branch or PR run needs the base and head branches.");
  if (input.pr.base === input.pr.head) throw new HttpError(400, "Pick two different branches.");
  const models = await pickModels(cfg, input);
  const brief = await leadBrief(project.id, input, project.requirements);
  const repo = resolve(input.pr.repo?.trim() || ROOT);
  if (!existsSync(repo)) throw new HttpError(400, `No folder at ${repo}`);
  if (!(await isRepo(repo))) throw new HttpError(400, `${repo} is not a git repository.`);
  // Without a preview provider both branches are built here, so their URLs must be allowed first.
  if (!cfg.preview?.provider) {
    if (!cfg.local?.start) throw new HttpError(400, "Add local.start to tripwire.config.ts (the command that starts your app) so Tripwire can build both branches.");
    try { for (const p of prPorts(cfg)) localUrl(cfg, p); } catch (e) { throw new HttpError(400, (e as Error).message); }
  }
  let rec: Active | undefined;
  let gotDir!: (id: string) => void, failed!: (e: Error) => void;
  const ready = new Promise<string>((res, rej) => { gotDir = res; failed = rej; });
  const meta = { projectId: project.id, startedFrom: "dashboard", browsers: input.browsers, freeMode: input.freeMode, budgetUsd: input.budgetUsd };
  // Build progress shows on the floor before the team exists.
  const note = (type: string, fields: Record<string, unknown>) => { if (dir) appendFileSync(join(dir, "events.jsonl"), JSON.stringify({ at: new Date().toISOString(), type, ...fields }) + "\n"); };
  let dir: string | undefined;
  void (async () => {
    try {
      const prep = await preparePr({
        root: ROOT, cfg, repo, base: input.pr!.base, head: input.pr!.head, title: input.pr!.title, mode: "app", meta,
        onStep: (message) => note("pr.step", { message }),
        onRunDir: (d) => {
          dir = d;
          const id = d.split(/[\\/]/).pop()!;
          rec = { id, projectId: project.id, startedAt: new Date().toISOString() };
          active.set(id, rec);
          gotDir(id);
        },
      });
      if (rec?.stopping) throw new Error(rec.stopping);
      const team = new Team({ root: ROOT, cfg, kind: "pr", runDir: prep.dir, pr: { info: prep.info, repo, summary: prep.summary, plan: prep.plan }, budgetUsd: input.budgetUsd, concurrency: input.concurrency, maxAgents: input.maxAgents, models, brief, meta });
      rec!.team = team;
      await db().run.upsert({ where: { id: rec!.id }, create: { id: rec!.id, projectId: project.id, kind: "pr", mode: "app", status: "running", budget: input.budgetUsd, prNumber: prep.info.number ?? null, baseRef: prep.info.base, headRef: prep.info.head }, update: { status: "running" } }).catch(() => {});
      const res = await team.start();
      await finishPr(prep.dir);
      await db().run.update({ where: { id: rec!.id }, data: { status: team.run.kill.killed ? "stopped" : "finished", verdict: res.verdict, costUsd: res.cost.totalUsd, tokensUsed: res.cost.totalTokens, endedAt: new Date() } }).catch(() => {});
    } catch (e) {
      if (!rec) { failed(e as Error); return; }
      const error = (e as Error).message.slice(0, 500);
      if (rec.team) rec.team.emit({ type: "run.error", error });
      else if (dir) {
        note("run.error", { error });
        note("run.finished", { verdict: "INCOMPLETE" });
        const file = join(dir, "run.json");
        const m = readJson<Record<string, unknown>>(file) ?? {};
        writeFileSync(file, JSON.stringify({ ...m, status: rec.stopping ? "stopped" : "finished", verdict: "INCOMPLETE", endedAt: new Date().toISOString(), error }, null, 2));
      }
      await db().run.update({ where: { id: rec.id }, data: { status: "failed", endedAt: new Date() } }).catch(() => {});
    } finally {
      if (dir) await stopBuilds(dir).catch(() => {});
      if (rec) rec.done = true;
    }
  })();
  const id = await ready.catch((e: Error) => { throw new HttpError(400, e.message); });
  return { id, models };
}

export async function stopRun(id: string) {
  runDir(id);
  const a = active.get(id);
  if (!a || a.done) throw new HttpError(409, "This run is not running in this dashboard. Runs from the CLI stop with Ctrl+C; Claude Code runs stop when you tell the Lead to stop.");
  a.stopping = "stopped from the dashboard";
  // A PR run still building has no team yet; it stops as soon as the builds are up.
  if (!a.team) return { stopping: id };
  a.team.emit({ type: "run.stopping", reason: a.stopping });
  await a.team.run.kill.kill(a.stopping);
  return { stopping: id };
}

/** Browsers still open across active runs (the Stop check reads this). */
export function activeRuns() {
  return [...active.values()].filter((a) => !a.done).map((a) => ({ id: a.id, projectId: a.projectId, startedAt: a.startedAt, stopping: a.stopping ?? null }));
}

/** Stops every run when the server shuts down, so no browser is left behind. */
export async function stopAll(reason: string) {
  await Promise.allSettled([...active.values()].filter((a) => !a.done).map(async (a) => { a.stopping = reason; await a.team?.run.kill.kill(reason); }));
}

// ---------- Reporter chat ----------

const ASK_SYSTEM = [
  "You are the Reporter on a Tripwire QA run. Someone watching the run asks you a question.",
  "Answer in plain English in two to six short sentences, using only the run data you are given.",
  "Name agents (like functional-1) and finding ids (like F-003) when they help. Say what is still going on and what is done.",
  "If the data does not answer the question, say so plainly. Never invent findings, numbers or results. Do not use em dashes.",
].join("\n");

export async function ask(id: string, question: string) {
  const q = question.trim().slice(0, 600);
  if (!q) throw new HttpError(400, "ask a question");
  const dir = runDir(id);
  const meta = readJson<Record<string, any>>(join(dir, "run.json")) ?? {};
  const events = parseLines(join(dir, "events.jsonl"));
  const agents = new Map<string, Record<string, unknown>>();
  for (const e of events) {
    const aid = e.agentId as string | undefined;
    if (!aid) continue;
    const a = agents.get(aid) ?? { id: aid };
    if (e.type === "agent.spawn") Object.assign(a, { type: e.agentType, scope: e.scope, status: "queued" });
    if (e.type === "agent.status") a.status = e.status;
    if (e.type === "agent.done") Object.assign(a, { status: e.status, summary: e.summary, steps: e.stepsUsed });
    if (e.type === "tool") Object.assign(a, { lastTool: e.tool, lastOk: e.ok });
    agents.set(aid, a);
  }
  const board = boardState(dir).map((e) => ({ id: e.id, type: e.type, severity: e.severity, title: e.title, page: e.page, by: e.agent, reviewedBy: e.reviewedBy, duplicateOf: e.duplicateOf }));
  const data = { run: { id, status: summarize(id).status, kind: meta.kind, verdict: meta.verdict, target: meta.target }, cost: costFromEvents(events), agents: [...agents.values()], findings: board };
  const spec: ModelSpec = meta.models?.cheap ?? { provider: "anthropic", model: DEFAULT_MODELS.anthropic.cheap };
  if (spec.provider !== "ollama" && !configuredProviders().includes(spec.provider)) throw new HttpError(400, `The Reporter uses ${spec.provider}, which has no API key here. Add one in Settings.`);
  const provider = createProvider(spec);
  const res = await provider.chat({ system: ASK_SYSTEM, messages: [{ role: "user", content: `Run data:\n${JSON.stringify(data)}\n\nQuestion: ${q}` }], maxTokens: 600, temperature: 0.2 });
  const costUsd = costOf(res.provider, res.model, res.usage) ?? 0;
  const a = active.get(id);
  if (a && !a.done && a.team) a.team.run.cost.add("reporter-chat", res.provider, res.model, res.usage);
  return { answer: res.text.trim(), model: `${res.provider}:${res.model}`, costUsd: Number(costUsd.toFixed(5)) };
}

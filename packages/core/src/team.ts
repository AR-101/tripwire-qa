// The QA team in App mode (spec sections 9 and 17, phase 5).
// The Lead runs as an agent whose only tools manage other agents: plan, spawn, wait,
// message, stop, define custom agents, read and review the board, update coverage and
// compile. It cannot touch a browser; that is enforced by its tool set, not by a prompt.
// Sub-agents run in parallel (in-process queue), each with its own browser, and talk
// to each other only through the findings board and requests to the Lead.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { z } from "zod";
import type { TripwireConfig } from "./config.ts";
import { boardState, postFinding } from "./board.ts";
import { listCases } from "./cases.ts";
import { PLAYBOOK_SECTIONS } from "./playbooks.ts";
import { buildReport } from "./reporting.ts";
import { saveFixGuides } from "./bugfile.ts";
import { agentContext, buildSystem, runAgent, startRun, type AgentEvent, type AgentResult, type RunHandle } from "./runner.ts";
import { ModelRouter, configuredProviders, createProvider, providerVia, DEFAULT_MODELS, type ModelSpec, type ProviderId, type LLMProvider } from "./llm/index.ts";
import { defineTool, type Tool, type ToolContext } from "./tools/registry.ts";
import { browserTools, browserEngines, ENGINES, installHint, type BrowserName } from "./tools/browser.ts";
import { netTools } from "./tools/net.ts";
import { secondEngineTools } from "./tools/second-engine.ts";
import { engineTools, detectStack, pickEngines, toolchain, canRunJava } from "./engines.ts";
import { boardTools } from "./tools/board.ts";
import { reaTools, reaEnabled, closeRea } from "./tools/rea.ts";
import { gitTools } from "./pr/git.ts";
import { cardId, cardLabel, cardNotes, deal, estimate, estimateLine, freshSeed, loadCatalogue, type Card } from "./arena/index.ts";
import { fixArena, saveFixArena, FIX_ARENA_MAX_BUGS } from "./fix-arena.ts";
import { crowdLine, milestoneHit, outcomeLabel, outcomeOf, placeOf, resolveGoal, summarize, writeCrowd, type CrowdResult, type CrowdUser } from "./crowd.ts";
import { challengeBrief, challengeState, challengeSummary, needsChallenge, RUBRIC_TEXT, type ChallengePolicy } from "./challenge.ts";
import { ChangeImpactOutput, codeMapBrief, fallbackPlan, planFromImpact, prVerdict, saveChange, type ChangePlan, type ChangeSummary, type PrInfo } from "./pr/change.ts";
import { routeLabel } from "./codegraph.ts";
import { witnessBugs } from "./witness.ts";
import { langTools } from "./tools/lang.ts";

// ---------- agent catalogue ----------

import type { Tier } from "./llm/pricing.ts";
const pick = (tools: Tool[], names: string[]) => tools.filter((t) => names.some((n) => (n.endsWith("*") ? t.name.startsWith(n.slice(0, -1)) : t.name === n)));
const ALL = [...browserTools, ...netTools, ...boardTools, ...reaTools, ...secondEngineTools, ...engineTools, ...langTools];
const TESTER_BOARD = ["findings.post", "findings.list", "evidence.attach", "test.saveCase"];
const BROWSER = ["browser.*", "a11y.scan", "layout.check"];
/** The second, independent engine (Selenium). Given to the agents whose results others rely on. */
const SECOND = "verify.secondEngine";

interface AgentType { tier: Tier; tools: string[]; stepBudget: number; playbook?: string }

/** Built-in agent types: model tier (spec 6), tools and default step budget (lead playbook). */
export const AGENT_TYPES: Record<string, AgentType> = {
  // rea.* only ever goes to Recon (spec 10), and only while REA is on (reaEnabled).
  recon: { tier: "strong", tools: [...BROWSER, "crawl.sitemap", "api.request", "rea.*", "findings.post", "findings.list"], stepBudget: 40 },
  smoke: { tier: "cheap", tools: [...BROWSER, SECOND, ...TESTER_BOARD], stepBudget: 15 },
  functional: { tier: "cheap", tools: [...BROWSER, "api.request", ...TESTER_BOARD], stepBudget: 60 },
  regression: { tier: "cheap", tools: [...BROWSER, SECOND, ...TESTER_BOARD], stepBudget: 40 },
  "end-to-end": { tier: "cheap", tools: [...BROWSER, SECOND, "api.request", ...TESTER_BOARD], stepBudget: 50 },
  exploratory: { tier: "strong", tools: [...BROWSER, "api.request", ...TESTER_BOARD], stepBudget: 80 },
  "usability-accessibility": { tier: "cheap", tools: [...BROWSER, ...TESTER_BOARD], stepBudget: 40 },
  "cross-browser": { tier: "cheap", tools: [...BROWSER, ...TESTER_BOARD], stepBudget: 50 },
  api: { tier: "cheap", tools: ["api.request", "crawl.sitemap", "verify.exportApiTests", ...TESTER_BOARD], stepBudget: 40 },
  performance: { tier: "cheap", tools: [...BROWSER, "perf.lighthouse", "api.request", ...TESTER_BOARD], stepBudget: 20 },
  payments: { tier: "cheap", tools: [...BROWSER, "api.request", ...TESTER_BOARD], stepBudget: 50 },
  forms: { tier: "cheap", tools: [...BROWSER, ...TESTER_BOARD], stepBudget: 50 },
  // Sinhala and Tamil: browses on Flash; lang.check asks Gemini Pro to judge the language itself.
  "sinhala-tamil": { tier: "cheap", tools: [...BROWSER, "lang.check", ...TESTER_BOARD], stepBudget: 30 },
  "security-hygiene": { tier: "cheap", tools: [...BROWSER, "api.request", "crawl.sitemap", ...TESTER_BOARD], stepBudget: 25 },
  reviewer: { tier: "strong", tools: [...BROWSER, SECOND, "api.request", "verify.exportApiTests", "findings.review", "findings.judge", "findings.challenge", ...TESTER_BOARD], stepBudget: 20 },
  // The Skeptic attacks findings in the challenge round. It can look at the product but cannot post, defend or judge.
  skeptic: { tier: "strong", tools: [...BROWSER, "api.request", "findings.attack", "findings.challenge", "findings.list"], stepBudget: 25 },
};

/** Agent types Tripwire starts itself. The Lead cannot spawn them. */
const INTERNAL_TYPES = new Set(["skeptic"]);
const CHALLENGE_BATCH = 4;

// ---------- models ----------

export interface ModelPlan { lead: ModelSpec; strong: ModelSpec; cheap: ModelSpec; reviewer: ModelSpec; fallback?: ModelSpec }

/** "anthropic:claude-haiku-5-5" -> spec. */
export function parseModel(s: string): ModelSpec {
  const i = s.indexOf(":");
  const provider = (i > 0 ? s.slice(0, i) : s) as ProviderId;
  const model = i > 0 ? s.slice(i + 1) : DEFAULT_MODELS[provider]?.cheap;
  if (!DEFAULT_MODELS[provider] || !model) throw new Error(`Unknown model "${s}". Use provider:model, e.g. anthropic:claude-haiku-5-5`);
  return { provider, model };
}

/**
 * Picks models from tripwire.config.ts `models` ({ lead, strong, cheap, reviewer, fallback }
 * as "provider:model") or from whichever providers have keys. The Reviewer uses a
 * different provider from the finders when one is configured (spec 9.7).
 */
export function resolveModels(cfg: TripwireConfig, env = process.env): ModelPlan {
  const m = (cfg.models ?? {}) as Record<string, string>;
  const unknown = Object.keys(m).filter((k) => !["lead", "strong", "cheap", "reviewer", "fallback"].includes(k));
  if (unknown.length) throw new Error(`Unknown key(s) in config models: ${unknown.join(", ")}. Use lead, strong, cheap, reviewer or fallback.`);
  // Gemini runs the team by default: Pro for the Lead, Recon, the breaker, the Skeptic and the Reviewer, Flash for the testers.
  const order: ProviderId[] = ["google", "anthropic", "openai", "xai", "ollama"];
  const have = configuredProviders(env);
  const primary = order.find((p) => have.includes(p) && p !== "ollama") ?? "ollama";
  const other = order.find((p) => have.includes(p) && p !== primary && p !== "ollama");
  const strong = m.strong ? parseModel(m.strong) : { provider: primary, model: DEFAULT_MODELS[primary].strong };
  const cheap = m.cheap ? parseModel(m.cheap) : { provider: primary, model: DEFAULT_MODELS[primary].cheap };
  // With Gemini the Reviewer stays on Gemini Pro; other providers keep the second-provider Reviewer (spec 9.7).
  const crossReviewer = other && primary !== "google" ? { provider: other, model: DEFAULT_MODELS[other].strong } : undefined;
  return {
    strong, cheap,
    lead: m.lead ? parseModel(m.lead) : strong,
    reviewer: m.reviewer ? parseModel(m.reviewer) : crossReviewer ?? strong,
    fallback: m.fallback ? parseModel(m.fallback) : other ? { provider: other, model: DEFAULT_MODELS[other].cheap } : undefined,
  };
}

/** Who uses which model in App mode, for `tripwire doctor` and the report. */
export function teamRoles(plan: ModelPlan): { role: string; model: ModelSpec }[] {
  const byTier = (t: Tier) => Object.entries(AGENT_TYPES).filter(([k, d]) => d.tier === t && !["skeptic", "reviewer"].includes(k)).map(([k]) => k[0].toUpperCase() + k.slice(1));
  return [
    { role: "Lead", model: plan.lead },
    { role: ["Skeptic", ...byTier("strong")].join(", "), model: plan.strong },
    { role: "Reviewer (judge)", model: plan.reviewer },
    { role: `Testers (${byTier("cheap").join(", ").toLowerCase()}) and the report writer`, model: plan.cheap },
  ];
}

/** Groups roles that share a model: "Lead, Skeptic, Reviewer: gemini-3.1-pro-preview". */
export function rolesLine(plan: ModelPlan): string {
  const names: Record<string, string[]> = {};
  const short = (r: string) => r.replace(/ \(.*$/, "");
  for (const { role, model } of teamRoles(plan)) (names[`${model.provider}:${model.model}`] ??= []).push(short(role));
  return Object.entries(names).map(([m, r]) => `${r.join(", ")}: ${m}`).join(" · ");
}

// ---------- outputs ----------

export const AgentOutput = z.object({
  status: z.enum(["PASS", "FAIL", "BLOCKED", "PARTIAL"]).describe("PASS: scope works; FAIL: bugs found; BLOCKED: could not test; PARTIAL: ran out of steps"),
  summary: z.string().describe("what you tested and what you found, plain English, under 120 words"),
  findingIds: z.array(z.string()).default([]),
  needsReviewIds: z.array(z.string()).default([]),
  coverage: z.array(z.object({ feature: z.string(), testType: z.string(), result: z.enum(["Passed", "Failed", "Not run", "Blocked"]) })).default([]),
  data: z.record(z.string(), z.unknown()).optional().describe("the playbook's own output fields (app map, errorStatesScanned, reviews, ...)"),
});
export type AgentOutputT = z.infer<typeof AgentOutput>;

export const LeadOutput = z.object({
  verdict: z.enum(["Ready", "Ready with risks", "Not ready", "PASS", "WARN", "FAIL"]),
  executiveSummary: z.string().describe("five sentences, plain English"),
  confirmedFindingIds: z.array(z.string()),
  needsReviewIds: z.array(z.string()).default([]),
  uncovered: z.array(z.object({ area: z.string(), reason: z.string() })).default([]),
});
export type LeadOutputT = z.infer<typeof LeadOutput>;

const ReportOutput = z.object({
  reportMarkdown: z.string().describe("the full report.md"),
  fixGuides: z.array(z.object({
    findingId: z.string().describe("the bug's board id, e.g. F-003"),
    whereToLook: z.string().describe("file and function from the evidence or the finder's hint; else the endpoint or page the evidence points at"),
    confidence: z.enum(["low", "medium", "high"]),
    why: z.string().optional().describe("one or two sentences tied to the evidence"),
    suggestedChange: z.string().optional().describe("one concrete change, not a rewrite"),
    retest: z.string().optional().describe("the exact check that proves the fix, with expected values"),
  })).default([]).describe("one Fix Guide per confirmed bug; Tripwire renders the bug files from the board and these"),
});

// ---------- team ----------

export interface TeamEvent { at: string; type: string; agentId?: string; [k: string]: unknown }

interface AgentRecord {
  id: string; type: string; tier: Tier; scope: string[]; successCriteria: string[]; stepBudget: number;
  model: string; status: "queued" | "running" | AgentResult["status"]; stopRequested?: string;
  inbox: string[]; reported: boolean; result?: AgentResult<AgentOutputT>; startedAt?: string; endedAt?: string;
  /** The tester card this agent was dealt (agent.spawnCrowd), if any. */
  card?: { id: string; label: string; persona: string; tour: string; technique: string; seed: number | string };
  promise?: Promise<void>;
}

export interface TeamOptions {
  root: string;
  cfg: TripwireConfig;
  kind?: "full" | "smoke" | "regression" | "pr" | "crowd";
  target?: string;
  budgetUsd?: number;
  concurrency?: number;
  maxAgents?: number;
  leadStepBudget?: number;
  models?: ModelPlan;
  /** Tests inject scripted models here; production uses real providers. */
  providerFor?: (role: "lead" | Tier | "reviewer" | "report", agentType: string) => LLMProvider;
  onEvent?: (e: TeamEvent) => void;
  /** Installed browser engines; detected on this machine when not given (tests pass their own). */
  engines?: Record<BrowserName, boolean>;
  /** Extra fields for run.json, for example the dashboard's project id. */
  meta?: Record<string, unknown>;
  /** Extra instructions for the Lead from whoever started the run (the dashboard, a regression re-run). */
  brief?: string;
  /** Print report.pdf when the run ends (default true; tests turn it off to stay quick). */
  reportPdf?: boolean;
  /** Use this run folder (the PR flow makes it first, because the builds log into it). */
  runDir?: string;
  /** The Fix Guide arena for Critical bugs (default: the config's `fixArena`, else off). */
  fixArena?: boolean;
  /** The video witness in the challenge round; defaults to the config's `witness` (on). */
  witness?: boolean;
  /** The bug challenge round (default: the config's, else "serious"). Pull request runs keep their base-branch check instead. */
  challenge?: ChallengePolicy;
  /** PR runs: the change, the repo it lives in and the plan (null until Change Impact has mapped it). */
  pr?: { info: PrInfo; repo: string; summary: ChangeSummary; plan: ChangePlan | null };
}


export class Team {
  readonly run: RunHandle;
  readonly opts: TeamOptions;
  readonly models: ModelPlan;
  private agents = new Map<string, AgentRecord>();
  private counters = new Map<string, number>();
  private custom = new Map<string, AgentType>();
  private running = 0;
  private queue: (() => void)[] = [];
  private leadInbox: string[] = [];
  private changed?: () => void;
  plan?: unknown;
  engines?: Record<BrowserName, boolean>;
  /** Engines the plan asked for that are not installed here; reported as uncovered. */
  private missingEngines = new Set<BrowserName>();
  coverage: { feature: string; cells: Record<string, string> }[] = [];

  constructor(opts: TeamOptions) {
    this.opts = opts;
    this.models = opts.models ?? resolveModels(opts.cfg);
    const target = opts.pr?.info.headUrl ?? opts.target ?? opts.cfg.targets[0].url;
    const kind = opts.pr ? "pr" : opts.kind ?? "full";
    this.run = startRun(opts.root, opts.cfg, { ...opts.meta, kind, target, challenge: opts.pr ? "off" : opts.challenge ?? opts.cfg.challenge ?? "serious", models: this.models, roles: teamRoles(this.models).map((r) => ({ role: r.role, model: `${r.model.provider}:${r.model.model}`, via: providerVia(r.model.provider) })), ...(opts.pr ? { pr: opts.pr.info } : {}) }, { usd: opts.budgetUsd ?? opts.cfg.budgetUsd ?? 5 }, opts.runDir);
    this.prPlan = opts.pr?.plan ?? undefined;
  }

  /** Which bugs must survive a challenge before they count. */
  get challenge(): ChallengePolicy { return this.isPr ? "off" : this.opts.challenge ?? this.opts.cfg.challenge ?? "serious"; }

  /** The change plan of a PR run; only its agent types (plus Reviewer and Recon) can be spawned. */
  prPlan?: ChangePlan;
  get isPr() { return !!this.opts.pr; }

  // ----- events -----
  emit(e: Omit<TeamEvent, "at">) {
    const ev = { at: new Date().toISOString(), ...e } as TeamEvent;
    appendFileSync(join(this.run.dir, "events.jsonl"), JSON.stringify(ev) + "\n");
    try { this.opts.onEvent?.(ev); } catch {}
    if (e.type === "agent.done" || e.type === "agent.request") this.changed?.();
  }
  private onAgentEvent = (e: AgentEvent) => {
    if (e.type === "tool") this.emit({ type: "tool", agentId: e.agentId, tool: e.step.tool, ok: e.step.ok, ms: e.step.ms, output: e.step.output.slice(0, 300) });
    else if (e.type === "llm") this.emit({ type: "llm", agentId: e.agentId, provider: e.provider, model: e.model, inputTokens: e.inputTokens, outputTokens: e.outputTokens, costUsd: e.costUsd, text: e.text, calls: e.calls });
    else this.emit({ type: "agent.status", agentId: e.agentId, status: e.status, detail: e.detail });
  };

  // ----- models -----
  private provider(role: "lead" | Tier | "reviewer" | "report", agentType: string): LLMProvider {
    if (this.opts.providerFor) return this.opts.providerFor(role, agentType);
    const spec = role === "lead" ? this.models.lead : role === "reviewer" ? this.models.reviewer : role === "strong" ? this.models.strong : this.models.cheap;
    const router = new ModelRouter(createProvider(spec), this.models.fallback && this.models.fallback.provider !== spec.provider ? createProvider(this.models.fallback) : undefined);
    router.onSwitch = (from, to, err) => this.emit({ type: "model.fallback", agentType, from: `${from.id}:${from.model}`, to: `${to.id}:${to.model}`, error: String((err as Error)?.message ?? err).slice(0, 200) });
    return router;
  }

  // ----- queue -----
  private async slot() {
    const max = this.opts.concurrency ?? 4;
    if (this.running < max) { this.running++; return; }
    await new Promise<void>((r) => this.queue.push(r));
    this.running++;
  }
  private release() { this.running--; this.queue.shift()?.(); }

  // ----- context for agents -----
  /** One line on which browser engines can be opened on this machine. */
  enginesNote() {
    if (!this.engines) return "";
    const have = ENGINES.filter((e) => this.engines![e]);
    const missing = ENGINES.filter((e) => !this.engines![e]);
    return missing.length
      ? `Browser engines installed here: ${have.join(", ") || "none"}. Not installed: ${missing.join(", ")}. browser.open fails for those, so do not plan or assign them; record them as Not run (the user can add them with ${installHint(missing)}).`
      : `Browser engines installed here: ${have.join(", ")}.`;
  }

  private runtimeNotes(id: string, type: string) {
    const acc = this.run.vault.describe();
    return [
      "## Runtime (App mode)",
      `You are agent \`${id}\` (${type}) in a Tripwire run. Use only the tools you are given; the Mode A equivalents in the playbooks do not apply.`,
      `Allowed targets: ${this.opts.cfg.targets.map((t) => `${t.url} (${t.env})`).join(", ")}. Everything else is blocked in code.`,
      acc.length ? `Test accounts (use the placeholder for passwords, it is filled in for you): ${acc.map((a) => `${a.role}: ${a.email} / ${a.password}`).join("; ")}.` : "No test accounts are configured.",
      this.enginesNote(),
      this.secondEngineNote(type),
      "Evidence: browser.screenshot, a11y.scan, layout.check, browser.console/network with save, and api.request with save return file paths. Cite those exact paths in findings.post evidence.",
      "Dialogs: a confirm, alert or prompt that an action opens is dismissed unless you pass dialog: \"accept\" on that click, press, select or goto. Every tool result lists the dialogs it saw, so read them before you conclude that a button does nothing.",
      "Playwright can click controls a person cannot reach. When a result has a warning, or layout.check reports an issue, believe that over a successful click.",
      "Post each problem with findings.post as soon as you have evidence. Check findings.list first so you do not refile what others found.",
      "You never spawn agents. If you need another kind of tester, call agent.request and the Lead decides.",
      this.prNotes(type),
      "When done (or nearly out of steps), call submit_result once.",
    ].filter(Boolean).join("\n");
  }

  /** Whether this run may use the second engine: on unless the config says no, and never on production. */
  private get secondEngineOn() {
    return this.opts.cfg.secondEngine !== false && process.env.TRIPWIRE_SECOND_ENGINE !== "0" && this.opts.cfg.targets.every((t) => t.env !== "production");
  }

  /** Tells the agents that hold verify.* what the engine picker decided for this project, and when to use it. */
  private secondEngineNote(type: string) {
    const tools = AGENT_TYPES[type]?.tools ?? [];
    const lines: string[] = [];
    if (tools.includes(SECOND) && this.secondEngineOn) {
      lines.push(type === "reviewer"
        ? "Second engine: before you confirm a Critical or High bug that shows in the browser, replay its steps with verify.secondEngine (Selenium WebDriver, a separate driver). Say in your review whether both engines agree. If they disagree and your steps were right, the bug depends on the engine: mark it needs_review. Give the journey a name and kind: \"bug\" so it is saved for replay."
        : "Second engine: when a critical flow passes, replay that one flow with verify.secondEngine (Selenium WebDriver, a separate driver) before you call it passed. A pass that only one engine sees is needs_review, not a pass. Once per flow is enough. Give the journey a name so it is saved: saved journeys are replayed later by code, with no model.");
    }
    if (tools.includes("verify.exportApiTests")) {
      const pick = pickEngines({ check: "api", stack: detectStack(this.opts.cfg.repo), selenium: false });
      const runs = canRunJava(toolchain()) && !this.opts.cfg.targets.some((t) => t.env === "production");
      if (pick.handover) lines.push(`Handover: this project is ${pick.handover === "Vitest" ? "Node" : "Java"}, so write each API bug you confirm (and the checks that pass) as ${pick.handover} tests with verify.exportApiTests, and name the file in the finding.`);
      else if (runs && (type === "api" || type === "reviewer")) lines.push("Second engine for APIs: before you report a Critical or High API bug, export its check (failsToday: true) and one check that passes with verify.exportApiTests and format: \"rest-assured\". It runs them with REST Assured, a separate HTTP engine, and says whether it saw the same as you. Once per bug is enough.");
      else lines.push("Handover: verify.exportApiTests writes API checks as runnable Vitest or REST Assured tests. Use it only when the Lead's notes ask for test files.");
      if (pick.handover === "Vitest" && !this.opts.cfg.targets.some((t) => t.env === "production")) lines.push("The export also runs the tests once with Vitest and says whether that run saw the same as you. A result the two disagree on is needs_review.");
      if (pick.handover === "REST Assured" && runs) lines.push("The export also runs the tests once with REST Assured and says whether it saw the same as you. A result the two engines disagree on is needs_review.");
    }
    return lines.join("\n");
  }

  /** What every agent in a PR run needs to know: which build is which, and the Reviewer's base check. */
  private prNotes(type: string) {
    const pr = this.opts.pr?.info;
    if (!pr) return "";
    const lines = [
      `This is a pull request run${pr.number ? ` (#${pr.number}${pr.title ? `: ${pr.title}` : ""})` : ""}: \`${pr.head}\` into \`${pr.base}\`. Test the change at ${pr.headUrl}; that is the build with the change.`,
    ];
    if (type === "reviewer") {
      lines.push(pr.baseUrl
        ? `The base build (${pr.base} before this change) runs at ${pr.baseUrl}. For every bug you review, repeat the same steps there and pass onBase in findings.review: "reproduces" if the same problem happens on the base build (it was already there, so it does not count against this change), "does not reproduce" if the base build works. Save evidence from the base build too.`
        : `There is no base build to compare with, so pass onBase: "not checked" in findings.review.`);
    } else if (pr.baseUrl) {
      lines.push(`Do not test ${pr.baseUrl}; the Reviewer uses it to check whether a bug was already there.`);
    }
    return lines.join("\n");
  }

  private requestTool(fromId: string): Tool {
    return defineTool({
      name: "agent.request",
      description: "Ask the Lead for another agent or for help (you cannot spawn agents yourself).",
      schema: z.object({ need: z.string().describe("what kind of testing is needed"), reason: z.string(), scope: z.array(z.string()).default([]) }),
      run: async (i) => {
        this.leadInbox.push(`${fromId} requests: ${i.need} on ${i.scope.join(", ") || "(no scope)"}. Reason: ${i.reason}`);
        this.emit({ type: "agent.request", agentId: fromId, need: i.need, reason: i.reason, scope: i.scope });
        return { sent: true };
      },
    });
  }

  // ----- spawn -----
  spawn(req: { type: string; scope: string[]; successCriteria: string[]; tier?: Tier; stepBudget?: number; brief?: string }, extra?: { extraTools?: string[]; notes?: string; card?: Card; seed?: number | string; forLead?: boolean }) {
    const def = AGENT_TYPES[req.type] ?? this.custom.get(req.type);
    // Tripwire's own agents (the challenge round) skip the Lead's limits; a carded tester the Lead asked for does not.
    const internal = extra && !extra.forLead ? extra : undefined;
    if (INTERNAL_TYPES.has(req.type) && !internal) throw new Error(`Tripwire starts "${req.type}" agents itself, in the challenge round. Spawn testers and reviewers instead.`);
    if (!def) throw new Error(`Unknown agent type "${req.type}". Built-in: ${Object.keys(AGENT_TYPES).join(", ")}. Custom: ${[...this.custom.keys()].join(", ") || "none"} (create one with agent.define).`);
    if (!internal && this.isPr && this.prPlan && !this.prPlan.allowedTypes.includes(req.type)) {
      throw new Error(`"${req.type}" is not in this PR's change plan (${this.prPlan.allowedTypes.join(", ")}), so it cannot run here. List what it would have covered as uncovered in run.compile.`);
    }
    // The Lead stops spawning at 85% so the challenge round and the report still have room. Tripwire's own agents run until the budget is spent.
    if (!internal && this.run.cost.stopSpawning) throw new Error(`Budget at ${Math.round(this.run.cost.used * 100)}%: no new agents. Compile now and list what is uncovered.`);
    if (internal && this.run.cost.used >= 1) throw new Error("the budget is spent");
    const max = this.opts.maxAgents ?? 25;
    if (!internal && this.agents.size >= max) throw new Error(`Agent limit (${max}) reached for this run. Compile with what you have.`);
    const n = (this.counters.get(req.type) ?? 0) + 1;
    this.counters.set(req.type, n);
    const id = `${req.type}-${n}`;
    const tier = req.tier ?? def.tier;
    const role = req.type === "reviewer" ? "reviewer" : tier;
    const model = this.provider(role, req.type);
    const rec: AgentRecord = { id, type: req.type, tier, scope: req.scope, successCriteria: req.successCriteria, stepBudget: Math.min(req.stepBudget ?? def.stepBudget, 150), model: `${model.id}:${model.model}`, status: "queued", inbox: [], reported: false };
    const card = extra?.card;
    if (card) rec.card = { id: cardId(card), label: cardLabel(card), persona: card.persona.name, tour: card.tour.name, technique: card.technique.name, seed: extra?.seed ?? "" };
    this.agents.set(id, rec);
    this.emit({ type: "agent.spawn", agentId: id, agentType: req.type, tier, model: rec.model, scope: req.scope, successCriteria: req.successCriteria, stepBudget: rec.stepBudget, ...(rec.card ? { card: rec.card.label } : {}) });

    const system = buildSystem(this.opts.root, def.playbook ?? req.type, [this.runtimeNotes(id, req.type), extra?.notes, card ? cardNotes(card) : ""].filter(Boolean).join("\n\n"));
    const task = [
      `Assignment from the Lead for ${id}:`,
      `Scope: ${req.scope.join(", ")}`,
      `Success criteria:\n${req.successCriteria.map((c) => `- ${c}`).join("\n")}`,
      req.brief ? `Notes from the Lead: ${req.brief}` : "",
      `Board so far: ${this.boardSummary(12)}`,
    ].filter(Boolean).join("\n\n");
    const rea = req.type === "recon" && reaEnabled(this.opts.cfg);
    const tools = [...pick(ALL, [...def.tools, ...(extra?.extraTools ?? [])]).filter((t) => (rea || !t.name.startsWith("rea.")) && (this.secondEngineOn || t.name !== SECOND)), ...(internal ? [] : [this.requestTool(id)])];
    const context: ToolContext = agentContext(this.run, id);
    // REA reads Recon's own page over a DevTools port that only this session's Chromium opens.
    if (tools.some((t) => t.name.startsWith("rea."))) context.browser.devtools = true;
    // A persona is real: its screen, touch, locale, motion setting and network speed are applied to this agent's browser.
    if (card && context.browser) context.browser.profile = card.persona.profile;

    rec.promise = (async () => {
      await this.slot();
      try {
        if (rec.stopRequested || this.run.kill.killed) { rec.status = "stopped"; return; }
        rec.status = "running"; rec.startedAt = new Date().toISOString();
        rec.result = await runAgent(this.run, {
          id, system, task, model, tools, stepBudget: rec.stepBudget, outputSchema: AgentOutput, context,
          onEvent: this.onAgentEvent, inbox: () => rec.inbox.splice(0), shouldStop: () => rec.stopRequested,
        }) as AgentResult<AgentOutputT>;
        rec.status = rec.result.status;
      } catch (e) {
        rec.status = "failed";
        rec.result = { agentId: id, status: "failed", text: "", stepsUsed: 0, turns: 0, error: (e as Error).message, messages: [] };
      } finally {
        rec.endedAt = new Date().toISOString();
        this.saveAgent(rec);
        this.emit({ type: "agent.done", agentId: id, status: rec.status, stepsUsed: rec.result?.stepsUsed, summary: rec.result?.output?.summary, error: rec.result?.error });
        this.release();
      }
    })();
    return { id, model: rec.model, tier, stepBudget: rec.stepBudget, queued: this.running >= (this.opts.concurrency ?? 4) };
  }

  // ----- user crowd -----

  /**
   * A crowd run: no Lead. Tripwire deals a persona to each simulated user, lets every one try
   * the goal through the guarded browser, and counts what happened in code. Users who did not
   * make it leave a screenshot of where they stopped; a place where three or more stopped goes
   * to the board for a person (or the Reviewer) to look at.
   */
  async startCrowd(input: { users: number; goal?: string; seed?: number | string; allowUnpriced?: boolean; onResult?: (r: CrowdResult) => void }) {
    const cfg = this.opts.cfg;
    const users = input.users;
    if (!Number.isInteger(users) || users < 2 || users > 50) throw new Error("A crowd is 2 to 50 users.");
    const goal = resolveGoal(cfg, input.goal);
    const seed = input.seed ?? freshSeed();
    const target = this.opts.target ?? cfg.targets[0].url;
    const model = this.models.cheap;
    const cat = loadCatalogue(this.opts.root);
    const cards = deal(users, seed, cat);
    const patienceOf = (c: Card) => c.persona.patience ?? 25;
    const est = estimate(cards.map((c) => ({ agents: 1, callsPerAgent: Math.round(patienceOf(c) * 0.8), provider: model.provider, model: model.model, inputTokensPerCall: 14_000 })));
    if (est.unpriced.length && !input.allowUnpriced && !this.opts.providerFor) throw new Error(`No price is known for ${est.unpriced.join(", ")}, so the dollar budget could not stop a crowd of ${users}. Pick a priced model for the cheap tier, or pass --allow-unpriced to run it anyway and watch the token count.`);
    this.engines = this.opts.engines ?? await browserEngines();
    this.emit({ type: "run.started", kind: "crowd", models: this.models, engines: this.engines });
    this.emit({ type: "crowd.started", users, seed, goal: goal.name, milestones: goal.milestones.map((m) => m.name), estimate: estimateLine(est) });
    const startUrl = new URL(goal.start ?? "/", target).href;
    const acc = this.run.vault.describe();
    const perUserUsd = Math.max(((this.run.cost.budgetUsd ?? 5) / users) * 2, 0.02);
    const results: CrowdUser[] = [];

    const one = async (card: Card, i: number) => {
      const id = `user-${i + 1}`;
      const patience = patienceOf(card);
      const provider = this.provider("cheap", "crowd-user");
      const rec: AgentRecord = { id, type: "crowd-user", tier: "cheap", scope: [goal.name], successCriteria: [], stepBudget: patience, model: `${provider.id}:${provider.model}`, status: "queued", inbox: [], reported: true,
        card: { id: cardId(card), label: card.persona.name, persona: card.persona.name, tour: "", technique: "", seed } };
      this.agents.set(id, rec);
      this.emit({ type: "agent.spawn", agentId: id, agentType: "crowd-user", tier: "cheap", model: rec.model, scope: [goal.name], successCriteria: [], stepBudget: patience, card: card.persona.name });
      const context = agentContext(this.run, id);
      context.browser.profile = card.persona.profile;
      const seen: string[] = [];
      const evidence: string[] = [];
      let where = startUrl, calls = 0;
      const said: { kind?: "done" | "gave_up"; text?: string } = {};
      const shot = async (label: string) => { try { if (context.browser.page) evidence.push(await context.browser.screenshot(label)); } catch { /* the page may be gone */ } };
      // After every action Tripwire looks at the page itself: where the user is, and which milestones it has passed.
      const track = async () => {
        const page = context.browser.page;
        if (!page) return;
        try {
          where = page.url();
          const pending = goal.milestones.filter((m) => !seen.includes(m.name));
          if (!pending.length) return;
          const text = pending.some((m) => m.text) ? await page.locator("body").innerText({ timeout: 1500 }).catch(() => "") : "";
          for (const m of pending) if (milestoneHit(m, where, text)) seen.push(m.name);
        } catch { /* navigating */ }
      };
      const ACTIONS = ["browser.open", "browser.goto", "browser.click", "browser.fill", "browser.select", "browser.press", "browser.scroll", "browser.hover", "browser.snapshot"];
      const tools: Tool[] = [
        ...pick(browserTools, ACTIONS).map((t) => ({ ...t, run: async (inp: unknown, ctx: ToolContext) => {
          try { return await t.run(inp as never, ctx); }
          finally { await track(); if (++calls === patience) await shot("last-step"); }
        } }) as Tool),
        defineTool({
          name: "crowd.done", description: "You reached the goal and the page shows it. Ends your session.",
          schema: z.object({ claim: z.string().min(8).describe("what on the page tells you the goal was reached") }),
          run: async (inp) => { await track(); await shot("done"); said.kind = "done"; said.text = inp.claim; return { ended: true }; },
        }),
        defineTool({
          name: "crowd.give_up", description: "Your persona would walk away now. Ends your session.",
          schema: z.object({ reason: z.string().min(12).describe("what you were doing, what you saw, why you stopped"), wanted: z.string().optional().describe("the thing you were trying to do next") }),
          run: async (inp) => { await track(); await shot("gave-up"); said.kind = "gave_up"; said.text = inp.wanted ? `${inp.reason} (Wanted: ${inp.wanted})` : inp.reason; return { ended: true }; },
        }),
      ];
      const notes = [
        "## Runtime (crowd run)",
        `You are \`${id}\`, one simulated user among ${users}. Use only the tools you are given.`,
        `Allowed target: ${target}. Everything else is blocked in code.`,
        acc.length ? `If the goal needs an account, use this test account (the password placeholder is filled in for you): ${acc[i % acc.length].role}: ${acc[i % acc.length].email} / ${acc[i % acc.length].password}.` : "No test account is configured. If the goal needs one, sign up the way a new visitor would if the product lets you.",
        "Dialogs: a confirm or prompt an action opens is dismissed unless you pass dialog: \"accept\" on that action.",
        "## Who you are",
        `**${card.persona.name}.** ${card.persona.how}${card.persona.profile.keyboardOnly ? " You can only use the keyboard: browser.press and browser.fill." : ""}`,
        `Your patience: ${patience} actions. A real person like you would not spend more.`,
      ].join("\n");
      const overBudget = () => (this.run.cost.snapshot().agents.find((a) => a.agentId === id)?.costUsd ?? 0) > perUserUsd;
      let status = "failed";
      let steps = 0;
      await this.slot();
      try {
        rec.status = "running"; rec.startedAt = new Date().toISOString();
        const r = await runAgent(this.run, {
          id, system: buildSystem(this.opts.root, "crowd-user", notes), model: provider, tools, stepBudget: patience, context,
          task: `Your goal: ${goal.name}.\nStart at ${startUrl}. Behave as your persona would, one action at a time. End with crowd.done when the page shows the goal was reached, or crowd.give_up when your persona would walk away.`,
          onEvent: this.onAgentEvent,
          shouldStop: () => (said.kind ? "the user finished" : overBudget() ? "this user's share of the budget is spent" : undefined),
        });
        status = r.status; steps = r.stepsUsed;
        rec.result = r as AgentResult<AgentOutputT>;
      } catch (e) {
        rec.result = { agentId: id, status: "failed", text: "", stepsUsed: steps, turns: 0, error: (e as Error).message, messages: [] };
      } finally {
        const { outcome, verified } = outcomeOf({ said: said.kind, status: said.kind ? "done" : status, goal, milestones: seen, overBudget: !said.kind && overBudget() });
        const p = card.persona.profile;
        const user: CrowdUser = {
          id, persona: card.persona.name, device: [p.viewport ?? "1440x900", p.touch && "touch", p.network && p.network !== "normal" && p.network, p.keyboardOnly && "keyboard only"].filter(Boolean).join(", "),
          outcome, verified, steps, patience, where: placeOf(where), milestones: seen, ...(said.text ? { said: said.text } : {}), evidence,
          costUsd: this.run.cost.snapshot().agents.find((a) => a.agentId === id)?.costUsd ?? 0,
        };
        results.push(user);
        rec.status = said.kind ? "done" : (status as AgentRecord["status"]);
        rec.endedAt = new Date().toISOString();
        this.saveAgent(rec);
        this.emit({ type: "agent.done", agentId: id, status: rec.status, stepsUsed: steps, summary: `${outcomeLabel(outcome)} at ${user.where}${said.text ? `: ${said.text.slice(0, 120)}` : ""}` });
        this.emit({ type: "crowd.user", agentId: id, persona: user.persona, outcome, where: user.where, milestones: seen });
        this.release();
      }
    };
    await Promise.allSettled(cards.map((c, i) => one(c, i)));
    results.sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
    const result = summarize(goal, seed, target, results);
    input.onResult?.(result);
    writeCrowd(this.run.dir, result);
    // The same place stopping three or more users is worth a person's look. It goes on the board as needs_review, with the screenshots.
    for (const s of result.stuckAt.filter((x) => x.users.length >= 3)) {
      try {
        postFinding(this.run.dir, {
          agent: "crowd", type: "needs_review", title: `${s.users.length} of ${users} crowd users stopped at ${s.where}`.slice(0, 140), page: s.where,
          actual: `Users ${s.users.join(", ")} did not reach the goal "${goal.name}" and ended on this page. In their own words: ${results.filter((u) => s.users.includes(u.id) && u.said).map((u) => `${u.id} (${u.persona}): ${u.said}`).join(" | ").slice(0, 900) || "they said nothing"}`,
          expected: `Users can get past this page on the way to "${goal.name}".`,
          evidence: s.evidence.map((path) => ({ kind: "screenshot", path, caption: "Where a crowd user stopped" })),
        });
      } catch (e) { this.emit({ type: "report.warning", message: `Could not post the crowd finding for ${s.where}: ${(e as Error).message}` }); }
    }
    const killed = this.run.kill.killed;
    const verdict = crowdLine(result);
    const meta = JSON.parse(readFileSync(join(this.run.dir, "run.json"), "utf8"));
    const final = { ...meta, endedAt: new Date().toISOString(), verdict, cost: this.run.cost.snapshot(), crowd: { users, seed, goal: goal.name, counts: result.counts } };
    writeFileSync(join(this.run.dir, "run.json"), JSON.stringify(final, null, 2));
    writeFileSync(join(this.run.dir, "report.md"), `# ${cfg.name}: crowd report\n\n**${verdict}** (goal: ${goal.name}, seed ${seed}).\n`);
    const built = await buildReport(this.run.dir, { clips: false, pdf: !killed && this.opts.reportPdf !== false });
    for (const e of built.errors) this.emit({ type: "report.warning", message: e });
    writeFileSync(join(this.run.dir, "run.json"), JSON.stringify({ ...final, status: killed ? "stopped" : "finished" }, null, 2));
    this.emit({ type: "run.finished", verdict, costUsd: this.run.cost.totalUsd });
    return { dir: this.run.dir, verdict, crowd: result, report: built.html || join(this.run.dir, "report.html"), pdf: built.pdf?.file ?? null, cost: this.run.cost.snapshot() };
  }

  // ----- tester cards -----

  /**
   * Starts `count` testers of one type on the same scope, each with a different card (persona,
   * tour and technique), dealt from a seed. The scope text is the same for all of them, word for
   * word; only the card differs. The estimate is worked out before anything is spent.
   */
  spawnCrowd(req: { type: string; count: number; scope: string[]; successCriteria: string[]; seed?: number | string; stepBudget?: number; brief?: string }) {
    const def = AGENT_TYPES[req.type] ?? this.custom.get(req.type);
    if (!def) throw new Error(`Unknown agent type "${req.type}".`);
    if (INTERNAL_TYPES.has(req.type) || ["reviewer", "recon", "api", "change-impact", "performance"].includes(req.type) || !def.tools.some((t) => t.startsWith("browser")))
      throw new Error(`Cards are for testers that use the product through a browser (exploratory, functional, end-to-end, usability-accessibility, forms, payments...). "${req.type}" is not one.`);
    const max = this.opts.maxAgents ?? 25;
    const room = max - this.agents.size;
    if (req.count > room) throw new Error(`A crowd of ${req.count} does not fit: ${room} agent${room === 1 ? "" : "s"} left of ${max} for this run. Ask for ${Math.max(room, 0)} or fewer.`);
    const seed = req.seed ?? freshSeed();
    const cards = deal(req.count, seed, loadCatalogue(this.opts.root));
    const tier = def.tier;
    const model = tier === "strong" ? this.models.strong : this.models.cheap;
    const est = estimate([{ agents: req.count, callsPerAgent: Math.round((req.stepBudget ?? def.stepBudget) * 0.6), provider: model.provider, model: model.model }]);
    this.emit({ type: "crowd.dealt", agentType: req.type, seed, cards: cards.map(cardLabel), estimate: estimateLine(est) });
    const agents = cards.map((card) => {
      const a = this.spawn({ type: req.type, scope: req.scope, successCriteria: req.successCriteria, stepBudget: req.stepBudget, brief: req.brief }, { card, seed, forLead: true });
      return { id: a.id, card: cardLabel(card) };
    });
    return { seed, agents, estimate: estimateLine(est), note: "Same scope for all of them; the card is the only difference. Repeat this deal with the same seed." };
  }

  private saveAgent(rec: AgentRecord) {
    mkdirSync(join(this.run.dir, "agents"), { recursive: true });
    const { promise: _p, inbox: _i, ...rest } = rec;
    const result = rec.result ? { ...rec.result, messages: undefined } : undefined;
    writeFileSync(join(this.run.dir, "agents", `${rec.id}.json`), JSON.stringify({ ...rest, result }, null, 2));
    if (rec.type === "recon" && rec.result?.output?.data) {
      writeFileSync(join(this.run.dir, "app-map.json"), JSON.stringify(rec.result.output.data, null, 2));
    }
  }

  // ----- lead operations -----
  private boardSummary(limit = 40) {
    const b = boardState(this.run.dir);
    if (!b.length) return "empty";
    return b.slice(-limit).map((e) => `${e.id} [${e.type}${e.severity ? " " + e.severity : ""}${e.duplicateOf ? " dup of " + e.duplicateOf : ""}${e.reviewedBy ? " reviewed" : ""}] ${e.title} (${e.page ?? "?"}, by ${e.agent})`).join("\n");
  }

  private agentReport(rec: AgentRecord) {
    const o = rec.result?.output;
    const data = o?.data ? JSON.stringify(o.data) : "";
    return {
      id: rec.id, type: rec.type, status: rec.status, stepsUsed: rec.result?.stepsUsed, stepBudget: rec.stepBudget,
      result: o ? { status: o.status, summary: o.summary, findingIds: o.findingIds, needsReviewIds: o.needsReviewIds, coverage: o.coverage, data: data.length > 6000 ? data.slice(0, 6000) + "…(full output in agents/" + rec.id + ".json)" : o.data } : undefined,
      error: rec.result?.error,
      lastText: !o ? rec.result?.text?.slice(0, 600) : undefined,
    };
  }

  /** Waits until at least one agent finishes (or a request arrives, or the timeout), then reports everything new. */
  async wait(ids: string[] | undefined, timeoutSec = 600) {
    const watch = [...this.agents.values()].filter((a) => (!ids || ids.includes(a.id)) && !a.reported);
    const pending = () => watch.filter((a) => a.status === "queued" || a.status === "running");
    const hasNews = () => this.leadInbox.length > 0 || watch.some((a) => !a.reported && !pending().includes(a));
    if (watch.length && !hasNews() && pending().length) {
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, timeoutSec * 1000);
        const onKill = () => { clearTimeout(t); resolve(); };
        this.run.kill.signal.addEventListener("abort", onKill, { once: true });
        this.changed = () => { if (hasNews()) { clearTimeout(t); this.changed = undefined; resolve(); } };
      });
    }
    this.changed = undefined;
    const finished = watch.filter((a) => !pending().includes(a));
    for (const a of finished) a.reported = true;
    return {
      finished: finished.map((a) => this.agentReport(a)),
      stillRunning: [...this.agents.values()].filter((a) => a.status === "queued" || a.status === "running").map((a) => ({ id: a.id, status: a.status })),
      requests: this.leadInbox.splice(0),
      board: this.boardSummary(),
      budget: this.run.cost.snapshot().budgetUsedPct + "% used",
      note: watch.length === 0 ? "Nothing to wait for: no unreported agents." : undefined,
    };
  }

  define(name: string, playbook: string, base: string, tier: Tier) {
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    if (!slug) throw new Error("name needs letters or digits");
    if (AGENT_TYPES[slug]) throw new Error(`"${slug}" is a built-in agent type`);
    if (!/^# .+/m.test(playbook)) throw new Error("playbook needs a '# <Name> Playbook' title");
    const missing = PLAYBOOK_SECTIONS.filter((s) => !new RegExp(`^## ${s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`, "m").test(playbook));
    if (missing.length) throw new Error(`playbook is missing sections: ${missing.join(", ")}`);
    if (playbook.includes("—")) throw new Error("playbook text must not use em dashes");
    const dir = join(this.opts.root, "playbooks", "custom");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${slug}.md`), playbook);
    const from = AGENT_TYPES[base] ?? AGENT_TYPES.functional;
    const type = `custom-${slug}`;
    this.custom.set(type, { tier, tools: from.tools, stepBudget: from.stepBudget, playbook: slug });
    this.emit({ type: "agent.define", agentType: type, base, file: `playbooks/custom/${slug}.md` });
    return { type, saved: `playbooks/custom/${slug}.md`, tools: from.tools };
  }

  message(id: string, text: string) {
    const rec = this.agents.get(id);
    if (!rec) throw new Error(`no agent ${id}`);
    if (rec.status !== "running" && rec.status !== "queued") throw new Error(`${id} is ${rec.status}; it cannot receive messages`);
    rec.inbox.push(`From the Lead: ${text}`);
    this.emit({ type: "agent.message", agentId: id, text });
    return { delivered: true };
  }

  stop(id: string, reason: string) {
    const rec = this.agents.get(id);
    if (!rec) throw new Error(`no agent ${id}`);
    rec.stopRequested = `stopped by the Lead: ${reason}`;
    this.emit({ type: "agent.stop", agentId: id, reason });
    return { stopping: id };
  }

  async allSettled() { await Promise.allSettled([...this.agents.values()].map((a) => a.promise)); }

  // ----- lead tools -----
  leadTools(): Tool[] {
    const t = this;
    return [
      defineTool({
        name: "plan.write",
        description: "Write the test plan (features with routes and risk, critical flows, browsers, viewports, out of scope). Required before wave 1.",
        schema: z.object({
          features: z.array(z.object({ name: z.string(), routes: z.array(z.string()), risk: z.enum(["Critical", "High", "Medium", "Low"]) })),
          criticalFlows: z.array(z.string()),
          browsers: z.array(z.string()).default(["chromium"]),
          viewports: z.array(z.string()).default(["1440x900", "375x812"]),
          outOfScope: z.array(z.object({ item: z.string(), reason: z.string() })).default([]),
          markdown: z.string().optional().describe("optional extra notes"),
        }),
        run: async (i) => {
          t.plan = i;
          const md = [`# Test plan`, "", "| Feature | Routes | Risk |", "|---|---|---|", ...i.features.map((f) => `| ${f.name} | ${f.routes.join(", ")} | ${f.risk} |`), "", "## Critical flows", ...i.criticalFlows.map((f) => `- ${f}`), "", `Browsers: ${i.browsers.join(", ")}. Viewports: ${i.viewports.join(", ")}.`, "", "## Out of scope", ...(i.outOfScope.length ? i.outOfScope.map((o) => `- ${o.item}: ${o.reason}`) : ["- nothing"]), i.markdown ? `\n${i.markdown}` : ""].join("\n");
          writeFileSync(join(t.run.dir, "plan.md"), md);
          writeFileSync(join(t.run.dir, "plan.json"), JSON.stringify(i, null, 2));
          t.emit({ type: "plan", features: i.features.length, criticalFlows: i.criticalFlows.length });
          const missing = i.browsers.filter((b): b is BrowserName => (ENGINES as string[]).includes(b) && !!t.engines && !t.engines[b as BrowserName]);
          for (const m of missing) t.missingEngines.add(m);
          return missing.length
            ? { saved: "plan.md", note: `${missing.join(" and ")} ${missing.length > 1 ? "are" : "is"} not installed on this machine, so ${missing.length > 1 ? "they" : "it"} will be reported as not covered. Do not assign ${missing.length > 1 ? "them" : "it"} to agents.` }
            : { saved: "plan.md" };
        },
      }),
      defineTool({
        name: "agent.spawn",
        description: `Start a sub-agent. Built-in types: ${Object.keys(AGENT_TYPES).join(", ")}, plus any custom-<name> type you create with agent.define. Give a narrow scope and checkable success criteria. Agents run in parallel, each with its own browser; call agent.wait to collect results.`,
        schema: z.object({
          type: z.string().describe("agent type"),
          scope: z.array(z.string()).min(1).describe("routes, flows or endpoints"),
          successCriteria: z.array(z.string()).min(1).describe("checkable statements"),
          tier: z.enum(["strong", "cheap"]).optional().describe("override the default model tier"),
          stepBudget: z.number().int().min(5).max(150).optional(),
          brief: z.string().optional().describe("anything else the agent should know (hints, findings to verify)"),
        }),
        run: async (i) => t.spawn(i),
      }),
      defineTool({
        name: "agent.spawnCrowd",
        description: "Start several testers of one type on the SAME scope, each dealt a different card: a persona (a phone in a hurry, a keyboard-only user, a first-timer...), a tour and a technique. Use it when one tester would only try the obvious path: variety finds what repetition misses. The persona changes the real browser (screen, touch, network speed). Returns the agents, the seed and a cost estimate.",
        schema: z.object({
          type: z.string().describe("a browser tester type, usually exploratory"),
          count: z.number().int().min(2).max(12),
          scope: z.array(z.string()).min(1).describe("the one scope they all share"),
          successCriteria: z.array(z.string()).min(1),
          seed: z.union([z.number(), z.string()]).optional().describe("repeat an earlier deal exactly"),
          stepBudget: z.number().int().min(5).max(150).optional(),
          brief: z.string().optional(),
        }),
        run: async (i) => t.spawnCrowd(i),
      }),
      defineTool({
        name: "agent.wait",
        description: "Wait for agents to finish. Returns as soon as any watched agent finishes or one asks you for help, with their outputs, the board and the budget.",
        schema: z.object({ ids: z.array(z.string()).optional().describe("only these agents (default: all)"), timeoutSec: z.number().int().min(5).max(1800).default(600) }),
        run: async (i) => t.wait(i.ids, i.timeoutSec),
      }),
      defineTool({
        name: "agent.message",
        description: "Send a hint to a running agent (it reads it on its next turn).",
        schema: z.object({ id: z.string(), text: z.string() }),
        run: async (i) => t.message(i.id, i.text),
      }),
      defineTool({
        name: "agent.stop",
        description: "Stop one agent (stuck, repeating errors, or no longer needed). Respawn with a narrower scope if needed.",
        schema: z.object({ id: z.string(), reason: z.string() }),
        run: async (i) => t.stop(i.id, i.reason),
      }),
      defineTool({
        name: "agent.define",
        description: "Create a custom agent type when no built-in agent fits a gap. The playbook must use the standard sections (Mission, When the Lead should use this agent, Inputs you will receive, Procedure, Techniques and checklists, How to judge pass or fail, Worked examples, Common false positives to avoid, Output schema, Stop conditions). Saved to playbooks/custom/.",
        schema: z.object({ name: z.string(), playbook: z.string().describe("full Markdown playbook"), baseToolsFrom: z.string().default("functional").describe("built-in type whose tools it gets"), tier: z.enum(["strong", "cheap"]).default("cheap") }),
        run: async (i) => t.define(i.name, i.playbook, i.baseToolsFrom, i.tier),
      }),
      defineTool({
        name: "board.read",
        description: "Read the findings board (latest state of every finding with evidence count, reviewer and merges).",
        schema: z.object({ type: z.enum(["bug", "observation", "needs_review"]).optional() }),
        run: async (i) => boardState(t.run.dir).filter((e) => !i.type || e.type === i.type).map((e) => ({
          id: e.id, type: e.type, severity: e.severity, priority: e.priority, title: e.title, page: e.page, element: e.element, agents: e.agents,
          evidence: e.evidence?.length ?? 0, reproduced: e.reproduced, reviewedBy: e.reviewedBy, duplicateOf: e.duplicateOf, steps: e.stepsToReproduce, expected: e.expected, actual: e.actual,
        })),
      }),
      ...pick(boardTools, ["findings.review"]),
      defineTool({
        name: "coverage.update",
        description: "Update the coverage matrix (feature x test type). Cells: Passed, Failed, Not run, Blocked.",
        schema: z.object({ rows: z.array(z.object({ feature: z.string(), cells: z.record(z.string(), z.enum(["Passed", "Failed", "Not run", "Blocked"])) })) }),
        run: async (i) => {
          for (const r of i.rows) {
            const row = t.coverage.find((c) => c.feature === r.feature);
            if (row) Object.assign(row.cells, r.cells); else t.coverage.push({ feature: r.feature, cells: { ...r.cells } });
          }
          writeFileSync(join(t.run.dir, "coverage.md"), coverageMarkdown(t.coverage));
          return { rows: t.coverage.length, notRun: t.coverage.flatMap((c) => Object.entries(c.cells).filter(([, v]) => v === "Not run").map(([k]) => `${c.feature}/${k}`)) };
        },
      }),
      defineTool({
        name: "budget.status",
        description: "Tokens and cost so far, per agent and total.",
        schema: z.object({}),
        run: async () => t.run.cost.snapshot(),
      }),
    ];
  }

  // ----- the run -----
  async runLead() {
    const lead = this.provider("lead", "lead");
    const cfg = this.opts.cfg;
    // Saved regression cases (tripwire-runs/cases/) are shared by both modes.
    const cases = listCases(this.opts.root, cfg.name);
    const kind = this.isPr ? "pr" : this.opts.kind ?? "full";
    const task = [
      `Run kind: ${kind}. Project: ${cfg.name}.`,
      this.prBrief(),
      `Allowed targets: ${cfg.targets.map((x) => `${x.url} (${x.env})`).join(", ")}. Main target: ${this.opts.target ?? cfg.targets[0].url}.`,
      cfg.criticalFlows?.length ? `Critical flows from the config:\n${cfg.criticalFlows.map((f) => `- ${f}`).join("\n")}` : "No critical flows configured: derive them from Recon.",
      `Test account roles: ${this.run.vault.describe().map((a) => a.role).join(", ") || "none"}.`,
      `Saved regression cases: ${cases.length ? cases.map((c) => c.name).join("; ") : "none"}.`,
      `Budget: $${this.run.cost.budgetUsd}. Spawning stops at 85%. Up to ${this.opts.concurrency ?? 4} agents run at once, at most ${this.opts.maxAgents ?? 25} in total.`,
      `Agent types: ${Object.entries(AGENT_TYPES).map(([k, v]) => `${k} (${v.tier}, ${v.stepBudget} steps)`).join(", ")}.`,
      this.enginesNote(),
      kind === "pr" ? "PR run: write the plan from the change plan above, spawn its agents with the scopes and success criteria given (Smoke first when it is in the plan, as the gate), send every bug (any severity) to a reviewer so it is checked on the base build, then compile with PASS, WARN or FAIL."
        : kind === "smoke" ? `Smoke run: recon (small), smoke on the main journey, ${this.challenge === "off" ? "review anything High or Critical, " : ""}compile.` : `Follow your procedure: recon, plan, smoke gate, wave 1 in parallel, monitor, fill gaps (check each agent's required output fields), ${this.challenge === "off" ? "review every High/Critical with a reviewer, " : ""}then compile.`,
      this.challenge === "off" ? "" : `Challenge round: after you compile, Tripwire itself puts ${this.challenge === "all" ? "every bug" : "every Critical and High bug"} through a Skeptic, a Defender and a Reviewer, and only the ones that survive count as confirmed. So do not spawn reviewers for those bugs; spend the budget on testing.${this.challenge === "all" ? "" : " Use a reviewer only for a Medium or Low bug you doubt."}`,
      "You never test yourself: you have no browser. Finish by calling run.compile with the verdict.",
      this.opts.brief ? `## Brief from whoever started this run\n${this.opts.brief}` : "",
    ].filter(Boolean).join("\n\n");
    const result = await runAgent(this.run, {
      id: "lead", system: buildSystem(this.opts.root, "lead", "## Runtime (App mode)\nYour tools: plan.write, agent.spawn, agent.spawnCrowd, agent.wait, agent.message, agent.stop, agent.define, board.read, findings.review, coverage.update, budget.status, run.compile. agent.wait blocks until an agent finishes, so spawn a wave, then wait."),
      task, model: lead, tools: this.leadTools(), stepBudget: this.opts.leadStepBudget ?? 120,
      outputSchema: LeadOutput, submitName: "run.compile", submitDescription: "Compile the run: verdict, five-sentence executive summary, confirmed and needs-review finding ids, and what was left uncovered. Ends the run.",
      onEvent: this.onAgentEvent,
    });
    return result;
  }

  private prBrief() {
    const pr = this.opts.pr;
    if (!pr) return "";
    const { info, summary } = pr;
    const plan = this.prPlan;
    return [
      "## The change",
      `Pull request${info.number ? ` #${info.number}` : ""}${info.title ? `: ${info.title}` : ""}. \`${info.head}\` (${info.headSha.slice(0, 7)}) into \`${info.base}\` (${info.baseSha.slice(0, 7)}).`,
      info.body ? `Description: ${info.body.slice(0, 1500)}` : "",
      `Head build (test this): ${info.headUrl}. ${info.baseUrl ? `Base build (only the Reviewer opens it, to check whether a bug was already there): ${info.baseUrl}.` : "No base build: every bug counts as new."}`,
      `Changed files (${summary.files.length}, +${summary.additions} / -${summary.deletions}): ${summary.files.slice(0, 40).map((f) => `${f.path} (${f.status}, ${f.class})`).join("; ")}.`,
      summary.codeMap?.routes.length ? `Pages and endpoints the change reaches (from ${summary.codeMap.engine}'s map of the code): ${summary.codeMap.routes.slice(0, 20).map((r) => `${routeLabel(r)} (${r.file}:${r.line})`).join("; ")}.` : "",
      plan ? `## Change plan (${plan.source === "code" ? "decided by Tripwire's rules" : plan.source === "change-impact" ? "from the Change Impact agent" : "fallback"})\nRisk: ${plan.risk}. ${plan.riskReason}\n${plan.agents.map((a) => `- ${a.type}: scope ${a.scope.join("; ")}. Success: ${a.successCriteria.join("; ")}. Why: ${a.why}`).join("\n")}\nOnly these types can be spawned: ${plan.allowedTypes.join(", ")} (recon only for the touched areas). Anything else is refused; list it as uncovered.` : "",
      plan && Object.keys(plan.fixHints).length ? `Fix hints for bug reports: ${JSON.stringify(plan.fixHints).slice(0, 2500)}` : "",
      "Verdict rules (checked in code): FAIL when a new High or Critical bug is confirmed, WARN for only new Medium or Low, PASS for none. A bug the Reviewer reproduces on the base build was already there and does not count.",
    ].filter(Boolean).join("\n");
  }

  /** Change Impact maps the diff to features and recommends agents (strong tier, read-only git). */
  async changeImpact(): Promise<ChangePlan> {
    const pr = this.opts.pr!;
    const id = "change-impact-1";
    const model = this.provider("strong", "change-impact");
    this.emit({ type: "agent.spawn", agentId: id, agentType: "change-impact", tier: "strong", model: `${model.id}:${model.model}`, scope: [`${pr.info.base}...${pr.info.head}`], successCriteria: ["every changed file mapped to features", "a recommended plan"], stepBudget: 30 });
    const ctx = {
      url: pr.info.headUrl, criticalFlows: this.opts.cfg.criticalFlows ?? [],
      cases: listCases(this.opts.root, this.opts.cfg.name), knownTypes: Object.keys(AGENT_TYPES),
    };
    const notes = [
      "## Runtime (App mode)",
      `You are agent \`${id}\` (change-impact). Your tools read the repository at this PR's two refs only: git.diff, git.files, git.read, git.grep (ref "head" or "base"). You have no browser.`,
      `Base: ${pr.info.base} (${pr.info.baseSha.slice(0, 7)}). Head: ${pr.info.head} (${pr.info.headSha.slice(0, 7)}). The head build runs at ${pr.info.headUrl}; scopes may name its pages.`,
      `Agent types you can recommend: ${Object.keys(AGENT_TYPES).filter((t) => t !== "reviewer" && t !== "recon").join(", ")}.`,
      `Critical flows: ${ctx.criticalFlows.join("; ") || "none configured"}. Saved regression cases: ${ctx.cases.map((c) => `${c.name}${c.tags?.length ? ` [${c.tags.join(", ")}]` : ""}`).join("; ") || "none"}.`,
      "Post one observation with findings.post: the overall risk and the top three risky changes. Then call submit_result with the Output schema.",
    ].join("\n");
    const task = [
      "Map this change to features and recommend the agents to test it.",
      `Pull request${pr.info.number ? ` #${pr.info.number}` : ""}${pr.info.title ? `: ${pr.info.title}` : ""}${pr.info.body ? `\nDescription: ${pr.info.body.slice(0, 1500)}` : ""}`,
      `Changed files: ${pr.summary.files.map((f) => `${f.path} (${f.status}, +${f.additions}/-${f.deletions}, ${f.class})`).join("; ")}.`,
      codeMapBrief(pr.summary),
    ].join("\n\n");
    let impact: z.infer<typeof ChangeImpactOutput> | undefined;
    let result: AgentResult | undefined;
    try {
      result = await runAgent(this.run, {
        id, system: buildSystem(this.opts.root, "change-impact", notes), task, model,
        tools: [...gitTools(pr.repo, pr.info.baseSha, pr.info.headSha), ...pick(boardTools, ["findings.post", "findings.list"])],
        stepBudget: 30, outputSchema: ChangeImpactOutput, context: agentContext(this.run, id), onEvent: this.onAgentEvent,
      });
      impact = result.output as typeof impact;
    } catch (e) {
      result = { agentId: id, status: "failed", text: "", stepsUsed: 0, turns: 0, error: (e as Error).message, messages: [] };
    }
    const plan = impact ? planFromImpact(pr.summary, impact, ctx) : fallbackPlan(pr.summary, ctx, result?.error ?? `Change Impact ended with status ${result?.status}`);
    saveChange(this.run.dir, { summary: pr.summary, plan, impact, status: "planned" });
    mkdirSync(join(this.run.dir, "agents"), { recursive: true });
    writeFileSync(join(this.run.dir, "agents", `${id}.json`), JSON.stringify({ id, type: "change-impact", status: result?.status, result: result ? { ...result, messages: undefined } : undefined }, null, 2));
    this.emit({ type: "agent.done", agentId: id, status: result?.status ?? "failed", stepsUsed: result?.stepsUsed, summary: impact ? `Risk ${impact.risk}: ${impact.riskReason}` : "No change map, so the fallback plan tests every critical flow.", error: result?.error });
    this.emit({ type: "pr.plan", source: plan.source, risk: plan.risk, agents: plan.agents.map((a) => a.type) });
    this.prPlan = plan;
    return plan;
  }

  // ----- fix guide arena -----

  /** Opt-in: Critical bugs get three competing fix proposals; the survivor replaces the ordinary Fix Guide. */
  private async fixArenas(confirmed: { id: string; severity?: string; duplicateOf?: string }[]) {
    if (!(this.opts.fixArena ?? this.opts.cfg.fixArena)) return;
    const bugs = boardState(this.run.dir).filter((f) => confirmed.some((c) => c.id === f.id) && f.severity === "Critical" && !f.duplicateOf).slice(0, FIX_ARENA_MAX_BUGS);
    if (!bugs.length) return;
    const repo = this.opts.pr?.repo ?? (this.opts.cfg.repo ? resolve(this.opts.root, this.opts.cfg.repo) : undefined);
    if (!repo || !existsSync(join(repo, ".git"))) {
      this.emit({ type: "report.warning", message: "The Fix Guide arena was asked for but there is no git repo to read. Set `repo` in tripwire.config.ts to the product's source folder. The ordinary Fix Guides were kept." });
      return;
    }
    const est = estimate([{ agents: bugs.length * 7, callsPerAgent: 6, provider: this.models.cheap.provider, model: this.models.cheap.model, inputTokensPerCall: 9000 }]);
    this.emit({ type: "fixarena.started", findings: bugs.map((b) => b.id), estimate: estimateLine(est) });
    for (const bug of bugs) {
      if (this.run.kill.killed || this.run.cost.exhausted) break;
      try {
        const rec = await fixArena({ run: this.run, repo, ref: this.opts.pr?.info.headSha ?? "HEAD", proposer: () => this.provider("cheap", "fix-arena"), judge: () => this.provider("reviewer", "fix-arena"), onEvent: this.onAgentEvent }, bug);
        saveFixArena(this.run.dir, rec);
        const win = rec.entries.find((e) => e.id === rec.winner);
        if (win) saveFixGuides(this.run.dir, [{ findingId: bug.id, ...win.proposal }], "reporter");
        this.emit({ type: "fixarena.done", findingId: bug.id, winner: win?.card ?? null, reason: rec.reason });
      } catch (e) { this.emit({ type: "report.warning", message: `Fix Guide arena for ${bug.id} did not finish: ${(e as Error).message}` }); }
    }
  }

  // ----- challenge round -----

  /** For the report: what each challenged bug went through. */
  challengeReport() {
    const state = challengeState(this.run.dir);
    return [...state.values()].map((s) => ({
      findingId: s.findingId, survived: s.outcome?.survived ?? null, score: s.outcome?.total, reason: s.outcome?.reason,
      attacksBeaten: s.attacks.filter((a) => a.state === "rebutted").map((a) => `${a.level}: ${a.title}`),
      attacksNotBeaten: s.attacks.filter((a) => a.state !== "rebutted").map((a) => `${a.level}: ${a.title} (${a.state})`),
    }));
  }

  private async runInternal(req: Parameters<Team["spawn"]>[0], internal: NonNullable<Parameters<Team["spawn"]>[1]>) {
    const a = this.spawn(req, internal);
    const rec = this.agents.get(a.id)!;
    rec.reported = true; // the Lead has finished; nobody waits on these
    await rec.promise;
    return rec;
  }

  /**
   * Every bug that owes a challenge gets one, in code, after the Lead has finished: a Skeptic
   * attacks, a Defender with the finder's playbook answers, a Reviewer re-runs and judges.
   * If the budget or the kill switch stops it, the bugs left over stay "not challenged".
   */
  async challengeAll() {
    const policy = this.challenge;
    if (policy === "off" || this.run.kill.killed) return;
    const st = challengeState(this.run.dir);
    const all = boardState(this.run.dir).filter((f) => needsChallenge(f, policy) && !st.get(f.id)?.outcome);
    if (!all.length) return;
    this.emit({ type: "challenge.started", findings: all.map((f) => f.id) });
    const rules = [
      "## The challenge round",
      "A serious bug only counts as confirmed if it survives this: a Skeptic attacks it, a Defender answers with fresh evidence, a Reviewer re-runs it and judges. Tripwire's rules, not anyone's opinion, decide the outcome.",
      "Use findings.challenge to read the claim, the attacks and the answers at any time.",
    ].join("\n");
    try {
      for (let i = 0; i < all.length; i += CHALLENGE_BATCH) {
        if (this.run.kill.killed) break;
        const batch = all.slice(i, i + CHALLENGE_BATCH);
        const ids = batch.map((f) => f.id);
        // 1. Attack
        await this.runInternal({
          type: "skeptic", scope: ids, stepBudget: 8 + 6 * ids.length,
          successCriteria: ["every finding in scope has findings.attack called once: real attacks, or `none` with what you checked"],
          brief: `Attack these findings. Check the product yourself where it helps; do not take the write-up on trust, and do not attack what is fine.\n\n${challengeBrief(this.run.dir, ids)}`,
        }, { notes: rules });
        // 2. Defend: a fresh agent with the finder's playbook, one per kind of finder.
        const attacked = batch.filter((f) => challengeState(this.run.dir).get(f.id)?.attacks.length);
        const byType = new Map<string, string[]>();
        for (const f of attacked) { const t = this.defenderType(f.agent); byType.set(t, [...(byType.get(t) ?? []), f.id]); }
        await Promise.all([...byType].map(([type, fids]) => this.runInternal({
          type, scope: fids, stepBudget: 10 + 8 * fids.length,
          successCriteria: ["every attack on every finding in scope is answered with findings.defend: conceded, or rebutted with fresh evidence"],
          brief: `You are the Defender for these findings in the challenge round. Another agent filed them; a Skeptic attacked them. For each attack, re-run what it questions. Concede if the Skeptic is right. Rebut only with evidence you just produced. Conceding a real flaw is better than defending it. Do not file new findings.\n\n${challengeBrief(this.run.dir, fids)}`,
        }, { extraTools: ["findings.defend", "findings.challenge"], notes: rules }).catch((e) => { this.emit({ type: "challenge.warning", message: `Defender for ${fids.join(", ")} did not run: ${(e as Error).message}` }); })));
        // 3. Judge
        await this.runInternal({
          type: "reviewer", scope: ids, stepBudget: 8 + 8 * ids.length,
          successCriteria: ["every finding in scope has findings.judge called once, after you re-ran it yourself"],
          brief: [
            "You are the judge of the challenge round for these findings. For each one: re-run it from a clean start and save fresh evidence, check every rebuttal against its evidence, then call findings.judge with your scores, your ruling on each rebuttal and the fresh evidence paths.",
            "Do not use findings.review for these: findings.judge records the outcome. Score honestly, a 7 is not a polite default. You are not told who filed these, and it does not matter.",
            `The rubric (0 to 10 each):\n${RUBRIC_TEXT}`,
            challengeBrief(this.run.dir, ids),
          ].join("\n\n"),
        }, { notes: rules });
      }
    } catch (e) {
      this.emit({ type: "challenge.warning", message: `The challenge round stopped early: ${(e as Error).message}` });
    }
    await this.witness();
    const sum = challengeSummary(this.run.dir, policy);
    this.emit({ type: "challenge.finished", survived: sum.survived, failed: sum.failed, notChallenged: sum.notChallenged });
  }

  /** The Gemini model that watches clips: the strong model if it is Gemini, else Gemini Pro if a Google key or Vertex is set up. */
  witnessModel(): ModelSpec | undefined {
    if (this.models.strong.provider === "google") return this.models.strong;
    const g = [this.models.lead, this.models.reviewer, this.models.cheap].find((m) => m.provider === "google");
    if (g) return { provider: "google", model: DEFAULT_MODELS.google.strong };
    return configuredProviders().includes("google") ? { provider: "google", model: DEFAULT_MODELS.google.strong } : undefined;
  }

  /** The video witness: one more check in the challenge round (witness.ts). */
  private async witness() {
    if ((this.opts.witness ?? this.opts.cfg.witness) === false || this.run.kill.killed || this.run.cost.exhausted) return;
    const spec = this.witnessModel();
    const provider = this.opts.providerFor ? this.opts.providerFor("strong", "video-witness") : spec ? createProvider(spec) : undefined;
    if (!provider) { this.emit({ type: "challenge.warning", message: "The video witness was skipped: it needs Gemini (GEMINI_API_KEY, or Vertex AI)." }); return; }
    this.emit({ type: "witness.started", model: `${provider.id}:${provider.model}` });
    const sum = await witnessBugs(this.run.dir, provider, { cost: this.run.cost, signal: undefined, onWarn: (message) => this.emit({ type: "challenge.warning", message }) });
    this.emit({ type: "witness.finished", ...sum });
  }

  /** The Defender uses the finder's playbook when the finder was a tester; otherwise a functional tester's. */
  private defenderType(agentId: string) {
    const type = this.agents.get(agentId)?.type ?? agentId.replace(/-\d+$/, "");
    const def = AGENT_TYPES[type] ?? this.custom.get(type);
    const ok = def && !INTERNAL_TYPES.has(type) && !["reviewer", "recon", "api", "change-impact"].includes(type) && def.tools.some((t) => t.startsWith("browser"));
    return ok ? type : "functional";
  }

  /** Verdict rules are checked in code so a model cannot call a release ready with a confirmed Critical. */
  checkVerdict(lead: LeadOutputT | undefined, leadError?: string) {
    if (this.isPr) {
      // PR verdicts count only bugs the change introduced (a bug the Reviewer reproduced on base does not count).
      const v = prVerdict(boardState(this.run.dir), { finished: !!lead });
      const notes = [...v.notes];
      if (!lead) notes.unshift(`Run incomplete: the Lead did not finish${leadError ? ` (${leadError.slice(0, 200)})` : ""}.`);
      else if (lead.verdict !== v.verdict) notes.unshift(`Verdict set to ${v.verdict} by Tripwire's rules (the Lead said ${lead.verdict}): ${v.reason}`);
      return { verdict: v.verdict as string, confirmed: [...v.fresh, ...v.onBase], notes };
    }
    const board = boardState(this.run.dir).filter((e) => !e.duplicateOf);
    // A bug that still owes a challenge is not confirmed: it is listed, and it keeps the run from coming out Ready.
    const ch = challengeSummary(this.run.dir, this.challenge);
    const owed = board.filter((e) => ch.notChallenged.includes(e.id));
    const confirmed = board.filter((e) => e.type === "bug" && !ch.notChallenged.includes(e.id));
    const critical = confirmed.filter((e) => e.severity === "Critical");
    const high = confirmed.filter((e) => e.severity === "High");
    const notes: string[] = [];
    if (ch.failed.length) notes.push(`${ch.failed.length} finding${ch.failed.length === 1 ? "" : "s"} did not survive the challenge round and ${ch.failed.length === 1 ? "is" : "are"} listed under Needs review: ${ch.failed.join(", ")}.`);
    if (owed.length) notes.push(`${owed.length} serious finding${owed.length === 1 ? " was" : "s were"} never challenged (${owed.map((e) => e.id).join(", ")}), so ${owed.length === 1 ? "it is" : "they are"} not confirmed and this verdict is not a release decision.`);
    let verdict: string = lead?.verdict ?? (critical.length ? "Not ready" : high.length ? "Ready with risks" : "Ready");
    // A run the Lead never finished is not evidence the product is fine: it can never come out Ready.
    if (!lead) {
      verdict = critical.length ? "Not ready" : "Incomplete";
      notes.push(`Run incomplete: the Lead did not finish${leadError ? ` (${leadError.slice(0, 200)})` : ""}. This verdict is not a release decision.`);
      return { verdict, confirmed, notes };
    }
    if (owed.length && !critical.length) return { verdict: "Incomplete", confirmed, notes };
    if (critical.length && (verdict === "Ready" || verdict === "Ready with risks")) { notes.push(`Verdict changed from ${verdict} to Not ready: ${critical.length} confirmed Critical bug(s).`); verdict = "Not ready"; }
    if (high.length && verdict === "Ready") { notes.push(`Verdict changed from Ready to Ready with risks: ${high.length} confirmed High bug(s).`); verdict = "Ready with risks"; }
    return { verdict, confirmed, notes };
  }

  async compile(lead?: AgentResult<LeadOutputT>) {
    await this.allSettled();
    await this.challengeAll();
    const out = lead?.output;
    const { verdict, confirmed, notes } = this.checkVerdict(out, lead ? lead.error ?? (lead.output ? undefined : `Lead status ${lead.status}`) : "the Lead did not start");
    if (!existsSync(join(this.run.dir, "coverage.md"))) writeFileSync(join(this.run.dir, "coverage.md"), coverageMarkdown(this.coverage));
    const reporter = this.provider("cheap", "report");
    const board = boardState(this.run.dir);
    const data = {
      project: this.opts.cfg.name, kind: this.isPr ? "pr" : this.opts.kind ?? "full", verdict, verdictNotes: notes,
      ...(this.opts.pr ? { pr: this.opts.pr.info, changePlan: this.prPlan ? { risk: this.prPlan.risk, riskReason: this.prPlan.riskReason, agents: this.prPlan.agents.map((a) => a.type) } : null } : {}),
      executiveSummary: out?.executiveSummary ?? "The Lead did not finish; this report was compiled from the board.",
      uncovered: [
        ...(out?.uncovered ?? []),
        ...[...this.missingEngines]
          .filter((e) => !(out?.uncovered ?? []).some((u) => new RegExp(e, "i").test(`${u.area} ${u.reason}`)))
          .map((e) => ({ area: `${e[0].toUpperCase()}${e.slice(1)} browser`, reason: `not installed on this machine (add it with ${installHint([e])})` })),
      ],
      plan: this.plan, coverage: this.coverage, cost: this.run.cost.snapshot(),
      agents: [...this.agents.values()].map((a) => ({ id: a.id, type: a.type, model: a.model, status: a.status, steps: a.result?.stepsUsed, summary: a.result?.output?.summary })),
      confirmedBugs: confirmed.filter((e) => !e.duplicateOf),
      challenge: this.challenge === "off" ? undefined : this.challengeReport(),
      needsReview: board.filter((e) => e.type === "needs_review" && !e.duplicateOf),
      observations: board.filter((e) => e.type === "observation" && !e.duplicateOf).map((e) => ({ id: e.id, title: e.title, page: e.page })),
    };
    this.emit({ type: "compile", verdict, confirmed: data.confirmedBugs.length });
    let reportMd = "";
    let fixGuides: z.infer<typeof ReportOutput>["fixGuides"] = [];
    const killed = this.run.kill.killed;
    if (!killed) {
      const r = await runAgent(this.run, {
        id: "report", system: buildSystem(this.opts.root, "report"), model: reporter, tools: [], stepBudget: 2, outputSchema: ReportOutput, maxTokens: 16000,
        task: [
          "Write the run's report.md from this data, and one Fix Guide per confirmed bug.",
          "Refer to bugs by their board ids (F-003), never BUG-xxx. Tripwire renders the bug files, the HTML report and the PDF from the board itself, so report.md links ids instead of repeating each bug in full.",
          "Use evidence paths exactly as given (relative to the run folder). Do not invent anything that is not in the data. A Fix Guide with no code or network evidence names the page or endpoint, with confidence low; never guess file names.",
          JSON.stringify(data),
        ].join("\n\n"),
        onEvent: this.onAgentEvent,
      });
      if (r.output) { reportMd = r.output.reportMarkdown; fixGuides = r.output.fixGuides; }
    }
    if (!reportMd) reportMd = fallbackReport(data);
    mkdirSync(join(this.run.dir, "bugs"), { recursive: true });
    writeFileSync(join(this.run.dir, "report.md"), reportMd);
    if (fixGuides.length) saveFixGuides(this.run.dir, fixGuides, "reporter");
    if (!killed) await this.fixArenas(confirmed);
    // The report reads the verdict, cost and end time from run.json, so they go in first. The status
    // flips once the report is built, so the dashboard never offers a half-built report.
    const meta = JSON.parse(readFileSync(join(this.run.dir, "run.json"), "utf8"));
    const final = { ...meta, endedAt: new Date().toISOString(), verdict, cost: this.run.cost.snapshot(), ...(this.isPr || notes.length ? { verdictNotes: notes } : {}) };
    writeFileSync(join(this.run.dir, "run.json"), JSON.stringify(final, null, 2));
    // A stopped run gets its bug files and HTML report straight away; clips and the PDF can be built
    // later from the dashboard or with `tripwire report`, so Stop stays quick.
    const built = await buildReport(this.run.dir, { clips: !killed, pdf: !killed && this.opts.reportPdf !== false });
    for (const e of built.errors) this.emit({ type: "report.warning", message: e });
    this.emit({ type: "report.built", clips: built.clips.length, bugFiles: built.bugFiles, pdf: built.pdf ? built.pdf.pages : null });
    writeFileSync(join(this.run.dir, "run.json"), JSON.stringify({ ...final, status: killed ? "stopped" : "finished" }, null, 2));
    this.emit({ type: "run.finished", verdict, costUsd: this.run.cost.totalUsd });
    return { dir: this.run.dir, verdict, report: built.html || join(this.run.dir, "report.html"), pdf: built.pdf?.file ?? null, confirmed: data.confirmedBugs.map((b) => ({ id: b.id, severity: b.severity, title: b.title })), cost: this.run.cost.snapshot() };
  }

  /** Full run: Lead manages the team, then compile. */
  async start() {
    this.engines = this.opts.engines ?? await browserEngines();
    this.emit({ type: "run.started", kind: this.isPr ? "pr" : this.opts.kind ?? "full", models: this.models, engines: this.engines });
    let lead: AgentResult<LeadOutputT> | undefined;
    try {
      if (this.isPr && !this.prPlan) await this.changeImpact();
      lead = await this.runLead() as AgentResult<LeadOutputT>;
    } finally {
      // Anything the Lead left running is stopped before compiling.
      for (const a of this.agents.values()) if (a.status === "queued" || a.status === "running") a.stopRequested = "the Lead finished the run";
      await closeRea(this.run.dir);
    }
    return this.compile(lead);
  }
}

export function coverageMarkdown(rows: { feature: string; cells: Record<string, string> }[]) {
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r.cells)))];
  if (!rows.length) return "# Coverage\n\nThe Lead recorded no coverage matrix.\n";
  return ["# Coverage", "", `| Feature | ${cols.join(" | ")} |`, `|---|${cols.map(() => "---").join("|")}|`, ...rows.map((r) => `| ${r.feature} | ${cols.map((c) => r.cells[c] ?? "Not run").join(" | ")} |`)].join("\n") + "\n";
}

function fallbackReport(d: { project: string; verdict: string; executiveSummary: string; confirmedBugs: { id: string; severity?: string; title: string; page?: string }[]; verdictNotes: string[] }) {
  return [`# ${d.project}: QA report`, "", `**Verdict: ${d.verdict}**`, "", d.executiveSummary, ...d.verdictNotes.map((n) => `\n> ${n}`), "", "## Confirmed bugs", "", "| ID | Severity | Title | Page |", "|---|---|---|---|", ...d.confirmedBugs.map((b) => `| ${b.id} | ${b.severity ?? ""} | ${b.title} | ${b.page ?? ""} |`)].join("\n");
}

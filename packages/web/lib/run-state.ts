// Folds a run's event stream (events.jsonl) and findings board (board.jsonl) into the
// view the QA Floor draws. The same model serves the live stream and replays: replay just
// feeds it the recorded lines in time order. "Moments" are the beats the floor animates
// (an assignment flying out, a finding card, the tripwire snapping); they are only
// recorded once the backlog has been applied, so opening a long run does not replay
// a hundred animations at once.
import { mergeBoard, type BoardEntry } from "@tripwire/core/board-merge";
import type { TeamEvent } from "./types";

export type Activity = "queued" | "thinking" | "testing" | "waiting" | "filing" | "reviewing" | "blocked" | "done" | "failed" | "stopped" | "idle";

export interface AgentView {
  id: string;
  type: string;
  tier?: string;
  model?: string;
  scope: string[];
  successCriteria: string[];
  stepBudget?: number;
  status: string;
  activity: Activity;
  steps: number;
  lastTool?: string;
  lastOk?: boolean;
  lastText?: string;
  pending?: string[];
  summary?: string;
  error?: string;
  costUsd: number;
  tokens: number;
  spawnedAt: string;
  endedAt?: string;
  findings: number;
  shots: string[];
  order: number;
  /** Wall-clock ms when this agent arrived while live (drives the walk-in). */
  liveAt?: number;
  /** Wall-clock ms when it finished while live (drives the cheer). */
  doneAt?: number;
}

export type FeedKind = "run" | "plan" | "spawn" | "tool" | "shot" | "finding" | "review" | "snap" | "done" | "request" | "message" | "stop" | "thinking" | "warn" | "compile";

export interface FeedItem {
  key: string;
  at: string;
  agentId: string;
  kind: FeedKind;
  text: string;
  ok?: boolean;
  shot?: string;
  findingId?: string;
  severity?: string;
}

/** `wall` is Date.now() when the moment was recorded, so views can tell fresh beats from old ones. */
export type Moment = { id: number; wall: number } & (
  | { kind: "spawn"; agentId: string }
  | { kind: "finding"; agentId: string; findingId: string; type: string; severity?: string }
  | { kind: "review"; agentId: string; findingId: string }
  | { kind: "snap"; agentId: string; findingId: string; severity?: string; title: string }
  | { kind: "message"; agentId: string }
  | { kind: "request"; agentId: string }
  | { kind: "done"; agentId: string; status: string }
  | { kind: "verdict"; verdict: string }
);
type DistOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type MomentInput = DistOmit<Moment, "id" | "wall">;

type Merged = BoardEntry & { judged?: boolean; agents?: string[] };

const FINAL: Record<string, Activity> = { done: "done", out_of_steps: "done", budget: "stopped", stopped: "stopped", refused: "failed", failed: "failed" };
const TESTING = /^(browser\.|api\.request|crawl\.|a11y\.|layout\.|perf\.)/;

function activityFor(calls: string[] | undefined): Activity {
  if (!calls?.length) return "thinking";
  if (calls.includes("agent.wait")) return "waiting";
  if (calls.some((c) => c === "findings.review")) return "reviewing";
  if (calls.some((c) => TESTING.test(c))) return "testing";
  if (calls.some((c) => c.startsWith("findings.") || c === "evidence.attach" || c === "test.saveCase" || c === "run.compile" || c === "submit_result")) return "filing";
  return "thinking";
}

/** "evidence/x.png" from a tool's (truncated) JSON output. */
function shotFrom(output: unknown) {
  const m = /"(?:path|screenshot)":\s*"(evidence\/[^"]+\.(?:png|jpe?g))"/i.exec(String(output ?? ""));
  return m?.[1];
}

function short(s: unknown, n = 120) {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
}

/** One line for the activity feed from a tool event. */
function toolLine(tool: string, ok: boolean, output: unknown) {
  const out = String(output ?? "");
  const url = /"url":\s*"([^"]+)"/.exec(out)?.[1];
  if (!ok) return `${tool} failed: ${short(out.replace(/^Error:\s*/, ""), 110)}`;
  switch (tool) {
    case "browser.open": return `opened a browser${url ? ` at ${url}` : ""}`;
    case "browser.goto": return `went to ${url ?? "a page"}`;
    case "browser.click": return "clicked";
    case "browser.fill": return "filled a field";
    case "browser.screenshot": return "took a screenshot";
    case "a11y.scan": return "ran an accessibility scan";
    case "layout.check": return "checked the layout";
    case "api.request": { const st = /"status":\s*(\d+)/.exec(out)?.[1]; return `called the API${st ? ` (${st})` : ""}`; }
    case "agent.spawn": return "assigned an agent";
    case "agent.wait": return "heard back from the team";
    case "plan.write": return "wrote the test plan";
    case "board.read": return "read the findings board";
    case "coverage.update": return "updated coverage";
    case "budget.status": return "checked the budget";
    default: return tool;
  }
}

export class RunModel {
  agents = new Map<string, AgentView>();
  feed: FeedItem[] = [];
  board: BoardEntry[] = [];
  moments: Moment[] = [];
  costUsd = 0;
  tokens = 0;
  plan?: { features: number; criticalFlows: number };
  compiled?: { verdict: string; confirmed: number };
  verdict?: string;
  startedAt?: string;
  endedAt?: string;
  lastAt?: string;
  stopping = false;
  models?: Record<string, { provider: string; model: string }>;
  version = 0;
  /** Moments are only recorded when live (after the backlog). */
  live = false;

  private seq = 0;
  private perAgent = new Map<string, number>();
  private types = new Map<string, string>();
  private snapped = new Set<string>();
  private mergedCache?: { v: number; list: Merged[] };

  /** Wall-clock ms when each finding first landed while live (drives the card flight). */
  freshAt = new Map<string, number>();

  private moment(m: MomentInput) {
    if (!this.live) return;
    this.moments.push({ ...m, id: ++this.seq, wall: Date.now() } as Moment);
    if (this.moments.length > 200) this.moments.splice(0, this.moments.length - 200);
  }
  private push(f: Omit<FeedItem, "key">) {
    this.feed.push({ ...f, key: `${f.at}-${this.feed.length}-${f.agentId}-${f.kind}` });
    if (this.feed.length > 400) this.feed.splice(0, this.feed.length - 400);
  }
  private agent(id: string, at: string, type?: string): AgentView {
    let a = this.agents.get(id);
    if (!a) {
      const t = type ?? (id === "lead" ? "lead" : id === "report" ? "report" : id.replace(/^tripwire-/, "").replace(/-\d+$/, ""));
      a = { id, type: t, scope: [], successCriteria: [], status: id === "lead" ? "running" : "idle", activity: id === "lead" ? "thinking" : "idle", steps: 0, costUsd: 0, tokens: 0, spawnedAt: at, findings: 0, shots: [], order: this.agents.size, liveAt: this.live && id !== "lead" ? Date.now() : undefined };
      this.agents.set(id, a);
    }
    return a;
  }

  apply(e: TeamEvent) {
    this.version++;
    this.lastAt = e.at;
    const id = e.agentId as string | undefined;
    switch (e.type) {
      case "run.started":
        this.startedAt = e.at;
        this.models = e.models as RunModel["models"];
        this.agent("lead", e.at);
        this.push({ at: e.at, agentId: "lead", kind: "run", text: "Run started. The Lead is reading the brief." });
        break;
      case "agent.status": {
        if (!id) break;
        const a = this.agent(id, e.at);
        a.status = String(e.status);
        a.activity = e.status === "running" ? "thinking" : FINAL[String(e.status)] ?? a.activity;
        if (e.status !== "running") { a.endedAt = e.at; if (e.detail) a.error = String(e.detail); if (this.live && a.activity === "done") a.doneAt ??= Date.now(); }
        break;
      }
      case "llm": {
        if (!id) break;
        const a = this.agent(id, e.at);
        a.costUsd = Number(e.costUsd ?? 0);
        this.perAgent.set(id, a.costUsd);
        let sum = 0;
        for (const v of this.perAgent.values()) sum += v;
        this.costUsd = sum;
        const t = Number(e.inputTokens ?? 0) + Number(e.outputTokens ?? 0);
        a.tokens += t;
        this.tokens += t;
        a.pending = e.calls as string[] | undefined;
        if (a.status === "running" || id === "lead") a.activity = activityFor(a.pending);
        if (e.text) {
          a.lastText = String(e.text);
          if (id === "lead" || id === "report") this.push({ at: e.at, agentId: id, kind: "thinking", text: short(e.text, 180) });
        }
        break;
      }
      case "tool": {
        if (!id) break;
        const a = this.agent(id, e.at);
        a.steps++;
        a.lastTool = String(e.tool);
        a.lastOk = !!e.ok;
        a.pending = undefined;
        if (a.status === "running" || id === "lead") a.activity = e.ok ? "thinking" : "blocked";
        const shot = e.ok ? shotFrom(e.output) : undefined;
        if (shot) a.shots.push(shot);
        if (["agent.spawn", "findings.post", "findings.review", "evidence.attach"].includes(String(e.tool)) && e.ok) break; // shown by their own lines
        this.push({ at: e.at, agentId: id, kind: shot ? "shot" : "tool", text: toolLine(String(e.tool), !!e.ok, e.output), ok: !!e.ok, shot });
        break;
      }
      case "agent.spawn": {
        if (!id) break;
        const a = this.agent(id, e.at, String(e.agentType));
        Object.assign(a, {
          type: String(e.agentType), tier: e.tier as string, model: e.model as string,
          scope: (e.scope as string[]) ?? [], successCriteria: (e.successCriteria as string[]) ?? [],
          stepBudget: e.stepBudget as number, status: "queued", activity: "queued" as Activity, spawnedAt: e.at,
        });
        this.push({ at: e.at, agentId: "lead", kind: "spawn", text: `Assigned ${id}: ${short((e.scope as string[])?.join(", "), 90)}` });
        this.moment({ kind: "spawn", agentId: id });
        break;
      }
      case "agent.done": {
        if (!id) break;
        const a = this.agent(id, e.at);
        a.status = String(e.status);
        a.activity = FINAL[a.status] ?? "done";
        a.endedAt = e.at;
        if (typeof e.stepsUsed === "number") a.steps = e.stepsUsed;
        if (e.summary) a.summary = String(e.summary);
        if (e.error) a.error = String(e.error);
        if (this.live && a.activity === "done") a.doneAt ??= Date.now();
        this.push({ at: e.at, agentId: id, kind: "done", ok: a.activity === "done", text: e.summary ? short(e.summary, 200) : `${a.status.replace(/_/g, " ")}${e.error ? `: ${short(e.error, 100)}` : ""}` });
        this.moment({ kind: "done", agentId: id, status: a.status });
        break;
      }
      case "plan":
        this.plan = { features: Number(e.features ?? 0), criticalFlows: Number(e.criticalFlows ?? 0) };
        this.push({ at: e.at, agentId: "lead", kind: "plan", text: `Wrote the test plan: ${e.features} features, ${e.criticalFlows} critical flows.` });
        break;
      case "agent.request":
        this.push({ at: e.at, agentId: id ?? "?", kind: "request", text: `Asks the Lead for: ${short(e.need, 120)}` });
        if (id) this.moment({ kind: "request", agentId: id });
        break;
      case "agent.message":
        this.push({ at: e.at, agentId: "lead", kind: "message", text: `To ${id}: ${short(e.text, 140)}` });
        if (id) this.moment({ kind: "message", agentId: id });
        break;
      case "agent.stop":
        this.push({ at: e.at, agentId: "lead", kind: "stop", text: `Stopped ${id}: ${short(e.reason, 120)}` });
        break;
      case "agent.define":
        this.push({ at: e.at, agentId: "lead", kind: "plan", text: `Created a custom agent type ${e.agentType}.` });
        break;
      case "model.fallback":
        this.push({ at: e.at, agentId: String(e.agentType ?? "run"), kind: "warn", text: `Switched model ${e.from} to ${e.to}.` });
        break;
      case "compile":
        this.compiled = { verdict: String(e.verdict), confirmed: Number(e.confirmed ?? 0) };
        this.push({ at: e.at, agentId: "lead", kind: "compile", text: `Compiling the report: ${e.confirmed} confirmed bugs, verdict ${e.verdict}.` });
        break;
      case "run.stopping":
        this.stopping = true;
        this.push({ at: e.at, agentId: "run", kind: "stop", text: "Stop pressed: every agent and browser is shutting down." });
        break;
      case "pr.step":
        this.push({ at: e.at, agentId: "run", kind: "plan", text: `Getting the builds ready: ${short(e.message, 150)}` });
        break;
      case "pr.plan": {
        const list = (e.agents as string[] | undefined) ?? [];
        const by = e.source === "code" ? "from the diff, no model needed" : e.source === "change-impact" ? "by Change Impact" : "by the fallback rule";
        this.push({ at: e.at, agentId: "lead", kind: "plan", text: `Change plan ${by}: ${list.join(", ") || "nothing"}${e.risk ? ` (risk ${e.risk})` : ""}.` });
        break;
      }
      case "challenge.started": {
        const ids = (e.findings as string[] | undefined) ?? [];
        this.push({ at: e.at, agentId: "run", kind: "review", text: `Challenge round: ${ids.join(", ")} must survive a Skeptic before ${ids.length === 1 ? "it counts" : "they count"}.` });
        break;
      }
      case "challenge.finished": {
        const n = (k: string) => ((e[k] as string[] | undefined) ?? []).length;
        this.push({ at: e.at, agentId: "run", kind: "review", text: `Challenge round done: ${n("survived")} survived, ${n("failed")} thrown out${n("notChallenged") ? `, ${n("notChallenged")} never challenged` : ""}.` });
        break;
      }
      case "challenge.warning":
        this.push({ at: e.at, agentId: "run", kind: "warn", text: short(e.message, 180) });
        break;
      case "crowd.dealt":
        this.push({ at: e.at, agentId: "lead", kind: "plan", text: `Dealt ${((e.cards as string[] | undefined) ?? []).length} tester cards (seed ${e.seed}). ${short(e.estimate, 120)}` });
        break;
      case "crowd.started":
        this.push({ at: e.at, agentId: "run", kind: "plan", text: `Crowd of ${e.users} users, goal: ${short(e.goal, 80)} (seed ${e.seed}). ${short(e.estimate, 120)}` });
        break;
      case "crowd.user":
        this.push({ at: e.at, agentId: String(e.agentId ?? "run"), kind: e.outcome === "reached" ? "done" : "warn", text: `${e.persona}: ${String(e.outcome).replace(/_/g, " ")} at ${e.where}.` });
        break;
      case "fixarena.started":
        this.push({ at: e.at, agentId: "run", kind: "plan", text: `Fix Guide arena for ${((e.findings as string[] | undefined) ?? []).join(", ")}. ${short(e.estimate, 120)}` });
        break;
      case "fixarena.done":
        this.push({ at: e.at, agentId: "run", kind: "review", text: `Fix Guide arena for ${e.findingId}: ${e.winner ? `won by "${e.winner}"` : "no winner, the ordinary guide stays"}.` });
        break;
      case "run.error":
        this.push({ at: e.at, agentId: "run", kind: "warn", text: `The run hit an error: ${short(e.error, 160)}` });
        break;
      case "run.finished":
        this.verdict = String(e.verdict);
        this.endedAt = e.at;
        for (const a of this.agents.values()) if (a.activity !== "done" && a.activity !== "failed") a.activity = a.status === "running" || a.status === "queued" ? "stopped" : a.activity;
        this.push({ at: e.at, agentId: "lead", kind: "run", text: `Run finished. Verdict: ${e.verdict}.` });
        this.moment({ kind: "verdict", verdict: String(e.verdict) });
        break;
    }
  }

  applyBoard(e: BoardEntry) {
    this.version++;
    this.lastAt = e.at > (this.lastAt ?? "") ? e.at : this.lastAt;
    this.board.push(e);
    const merged = mergeBoard(this.board.filter((x) => x.id === e.id))[0] as Merged;
    const prev = this.types.get(e.id);
    const finder = this.agent(merged.agent, e.at);
    if (!prev) {
      finder.findings++;
      if (this.live) this.freshAt.set(e.id, Date.now());
      this.push({ at: e.at, agentId: e.agent, kind: "finding", findingId: e.id, severity: merged.severity, text: `Filed ${e.id} (${merged.type.replace("_", " ")}): ${short(merged.title, 110)}` });
      this.moment({ kind: "finding", agentId: e.agent, findingId: e.id, type: merged.type, severity: merged.severity });
    } else if (e.reviewedBy || e.agent === "lead" || /^reviewer/.test(e.agent)) {
      const what = merged.duplicateOf ? `merged it into ${merged.duplicateOf}` : `${merged.type === "bug" ? "confirmed" : "marked"} it as ${merged.type === "bug" ? merged.severity ?? "a bug" : merged.type.replace("_", " ")}`;
      this.push({ at: e.at, agentId: e.agent, kind: "review", findingId: e.id, severity: merged.severity, text: `Reviewed ${e.id} and ${what}.` });
      this.moment({ kind: "review", agentId: e.agent, findingId: e.id });
    }
    if (merged.type === "bug" && !merged.duplicateOf && !this.snapped.has(e.id)) {
      this.snapped.add(e.id);
      this.push({ at: e.at, agentId: merged.agent, kind: "snap", findingId: e.id, severity: merged.severity, text: `Tripwire! ${e.id} is a ${merged.severity ?? ""} bug: ${short(merged.title, 100)}` });
      this.moment({ kind: "snap", agentId: merged.agent, findingId: e.id, severity: merged.severity, title: merged.title });
    }
    this.types.set(e.id, merged.type);
  }

  get findings(): Merged[] {
    if (this.mergedCache?.v !== this.version) this.mergedCache = { v: this.version, list: mergeBoard(this.board) as Merged[] };
    return this.mergedCache.list;
  }

  /** Lead first, then everyone in the order they were assigned. */
  get team(): AgentView[] {
    return [...this.agents.values()].sort((a, b) => (a.id === "lead" ? -1 : b.id === "lead" ? 1 : a.order - b.order));
  }
}

/** Events and board lines in one time-ordered list (for replays). */
export type TimelineItem = { at: string; t: number; ev?: TeamEvent; board?: BoardEntry };

export function mergeTimeline(events: TeamEvent[], board: BoardEntry[]): TimelineItem[] {
  const out: TimelineItem[] = [
    ...events.map((ev) => ({ at: ev.at, t: Date.parse(ev.at), ev })),
    ...board.map((b) => ({ at: b.at, t: Date.parse(b.at), board: b })),
  ];
  return out.filter((x) => Number.isFinite(x.t)).sort((a, b) => a.t - b.t);
}

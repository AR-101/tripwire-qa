// Shapes the dashboard API returns (engine/*.ts). Kept by hand and small on purpose.
import type { BoardEntry } from "@tripwire/core/board-merge";

export type { BoardEntry };
export type Severity = "Critical" | "High" | "Medium" | "Low";
export type RunStatus = "running" | "finished" | "stopped" | "interrupted" | "idle";

export interface RunSummary {
  id: string;
  status: RunStatus;
  mode: "app" | "claude-code";
  project: string;
  projectId: string | null;
  kind: string;
  target: string | null;
  verdict: string | null;
  startedAt: string | null;
  endedAt: string | null;
  costUsd: number | null;
  tokens: number | null;
  budgetUsd: number | null;
  agents: number;
  findings: { bugs: number; needsReview: number; observations: number };
  severity: Record<Severity, number>;
  hasEvents: boolean;
  hasReport: boolean;
  prNumber: number | null;
  pr?: PrSummary | null;
  stoppable: boolean;
}

/** Branch and PR runs: what changed, what ran and how the bugs split. */
export interface PrSummary {
  number: number | null;
  title: string | null;
  url: string | null;
  base: string;
  head: string;
  headSha: string | null;
  headUrl: string | null;
  baseUrl: string | null;
  files: number | null;
  additions: number | null;
  deletions: number | null;
  changeKind: string | null;
  risk: string | null;
  planSource: string | null;
  planned: string[];
  newBugs: number;
  alreadyOnBase: number;
  hasComment: boolean;
  posted: { comment: string | null; at: string | null } | null;
}

export interface Branches { repo: string; current: string | null; base: string | null; branches: { name: string; when: string; subject: string }[] }

export interface Project {
  id: string;
  name: string;
  source: "config" | "dashboard";
  environment: string;
  targets: { url: string; env: string }[];
  criticalFlows: string[];
  testAccounts: { role: string; email: string }[];
  repoUrl: string | null;
  hasRequirements: boolean;
  budgetUsd: number | null;
  rateLimitPerSecond: number | null;
  noticeAcceptedAt: string | null;
  createdAt: string;
  runs?: number | RunSummary[];
  lastRun?: RunSummary | null;
}

export type MergedFinding = BoardEntry & { judged?: boolean; agents?: string[] };

export interface AgentFile {
  id: string;
  type: string;
  tier?: string;
  model?: string;
  status: string;
  scope?: string[];
  stepBudget?: number;
  stepsUsed?: number;
  summary?: string;
  verdict?: string;
  coverage?: { feature: string; testType: string; result: string }[];
  error?: string;
  startedAt?: string;
  endedAt?: string;
}

/** A bug's video clip, cut from an agent's session video (see packages/core/src/clips.ts). */
export interface Clip {
  findingId: string;
  file: string;
  source: string;
  from: number;
  to: number;
  seconds: number;
  agent: string;
  moments: number[];
  matched: boolean;
  poster?: string;
}

export interface RunDetail {
  summary: RunSummary;
  meta: Record<string, unknown> & { models?: Record<string, { provider: string; model: string }>; target?: string; kind?: string };
  cost: { totalUsd: number; totalTokens: number; budgetUsd?: number; budgetUsedPct: number; agents: { agentId: string; calls: number; costUsd: number; usage: Record<string, number>; unpriced: string[] }[] } | null;
  board: MergedFinding[];
  agents: AgentFile[];
  plan: { features: { name: string; routes: string[]; risk: string }[]; criticalFlows: string[]; browsers: string[]; viewports: string[]; outOfScope: { item: string; reason: string }[] } | null;
  coverage: { columns: string[]; rows: { feature: string; cells: Record<string, string> }[] } | null;
  bugFiles: string[];
  report: { md: boolean; html: boolean; pdf?: boolean };
  clips?: Clip[];
  feedback: { findingId: string; verdict: string; reason: string | null; at: string }[];
  /** Tickets filed for each finding (Jira or an MCP tracker), by finding id. */
  tickets?: Record<string, TicketLinkView[]>;
  /** The bug challenge round: who survived, who was thrown out, who still owes one, and each exchange. */
  challenge?: { policy: "serious" | "all" | "off"; survived: string[]; failed: string[]; notChallenged: string[]; rounds: Record<string, ChallengeRound> };
  crowd?: CrowdView | null;
  /** Tester cards by agent id. */
  cards?: Record<string, string>;
}

export interface ChallengeAttack { n: number; level: "FATAL" | "MAJOR" | "MINOR"; title: string; problem: string; by: string; state: "open" | "conceded" | "rebutted" | "standing"; answer?: string; answeredBy?: string; evidence?: string[] }
export interface ChallengeRound { phase: "attacked" | "defended" | "judged"; survived: boolean | null; score: number | null; reason: string | null; judgedBy: string | null; noAttacks: string | null; attacks: ChallengeAttack[] }
export type CrowdOutcome = "reached" | "gave_up" | "stuck" | "out_of_budget" | "stopped" | "error";
export interface CrowdView {
  goal: { name: string; milestones: { name: string }[] }; seed: number | string; target: string;
  users: { id: string; persona: string; device: string; outcome: CrowdOutcome; verified: boolean | null; steps: number; patience: number; where: string; milestones: string[]; said?: string; evidence: string[] }[];
  counts: Record<CrowdOutcome, number>;
  funnel: { milestone: string; reached: number }[];
  byPersona: { persona: string; users: number; reached: number }[];
  stuckAt: { where: string; users: string[]; evidence: string[] }[];
  comparison?: { base: { users: number; reached: number }; head: { users: number; reached: number }; delta: number; lost: string[]; gained: string[]; warning?: string };
}

export interface TicketLinkView { system: string; key: string; url: string | null; pending?: number }

export interface JiraView {
  site: string; email: string; tokenSet: boolean; project: string; issueType: string; labels: string[];
  priorities: Record<string, string>; maxAttachmentMb: number;
  sources: Record<string, string | undefined>; saved: string[]; ready: boolean;
}
export interface JiraCheck {
  ok: boolean; site: string; account?: string; project?: { key: string; name: string; issueTypes: string[] };
  issueType: string; priorities: { severity: string; priority: string; exists: boolean }[]; problems: string[]; sources: Record<string, string>;
}
export interface McpCallView { tool: string; args: Record<string, unknown> }
export interface McpServerSpec {
  command?: string; args?: string[]; env?: Record<string, string>; cwd?: string; url?: string; headers?: Record<string, string>;
  tickets?: { create: McpCallView; search?: McpCallView }; notify?: McpCallView & { onFinish?: boolean }; timeoutSec?: number;
}
export interface McpServerView {
  name: string; source: "settings" | "tripwire.config.ts"; runs: string; problem: string | null; transport: "stdio" | "http";
  server: McpServerSpec;
  tickets: { create: string; search: string | null } | null;
  notify: { tool: string; onFinish: boolean } | null;
}
export interface McpToolsView {
  name: string; runs: string;
  tools: { name: string; description: string; inputSchema: Record<string, unknown> }[];
  suggest: Partial<Record<"create" | "search" | "notify", { tool: string; args: Record<string, unknown>; needs: string[] }>>;
}
export interface TicketTarget { to: string; label: string; kind: "jira" | "mcp"; ready: boolean; attachments: boolean; problem: string | null }
export interface RunTickets {
  targets: TicketTarget[]; pr: boolean;
  bugs: { findingId: string; title: string; severity: string | null; onBase: string | null; tickets: TicketLinkView[] }[];
}
export type PushAction = "created" | "linked" | "exists" | "would-create" | "failed";
export interface PushItem {
  findingId: string; title: string; severity?: string; hash: string; action: PushAction; key?: string; url?: string;
  attached: string[]; skippedFiles: { path: string; reason: string }[]; notes: string[]; error?: string;
}
export interface PushResult {
  system: string; label: string; runId: string; dryRun: boolean; items: PushItem[];
  created: number; linked: number; existing: number; failed: number;
}

export interface TeamEvent {
  at: string;
  type: string;
  agentId?: string;
  [k: string]: unknown;
}

export interface Settings {
  keys: Record<string, { set: boolean; source: "settings" | "env" | null }>;
  ollamaUrl: string;
  ollamaUrlSource: "settings" | "env" | "default";
  models: Partial<Record<"lead" | "strong" | "cheap" | "reviewer" | "fallback", string>>;
  runDefaults: { budgetUsd: number; concurrency: number; maxAgents: number; rateLimitPerSecond: number; browsers: ("chromium" | "firefox" | "webkit")[]; challenge: "project" | "serious" | "all" | "off" };
  providers: { id: string; configured: boolean; defaults: { strong: string; cheap: string } }[];
  ollama?: { reachable: boolean; url: string; models: string[]; error?: string };
}

export interface PlaybookInfo {
  name: string;
  title: string;
  kind: "agent" | "custom" | "shared";
  mission: string;
  lines: number;
  updatedAt: string;
  ok: boolean;
  problems: string[];
  examples: number;
  content?: string;
}

/** A journey both browser engines agreed on, replayed by code with no model. */
export interface SavedJourney {
  id: string;
  name: string;
  kind: "flow" | "bug";
  start: string;
  steps: string[];
  runId: string;
  savedBy?: string;
  savedAt?: string;
  last?: {
    at: string;
    outcome: "still works" | "broke" | "bug still there" | "bug no longer shows";
    good: boolean;
    ms: number;
    failedStep?: { n: number; detail: string };
    /** Elements that were found another way on the last replay, in plain words. */
    repairs: { step: number; from: string; to: string }[];
  };
}

export interface SavedCase {
  id: string;
  name: string;
  steps: string[];
  lastResult?: string;
  lastRunAt?: string;
  lastRunId?: string;
  project?: string;
  journey?: string;
  environment?: string;
  tags?: string[];
  savedBy?: string;
  /** Values the last good run saw (for example a redirect target), checked again on a re-run. */
  expectedValues?: Record<string, unknown>;
  lastRun?: RunSummary | null;
}

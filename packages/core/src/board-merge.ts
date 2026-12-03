// Findings board merge rules as a pure function (no Node imports), so the engine and
// the dashboard (which replays a run in the browser) fold board.jsonl the same way.

export interface BoardEntry {
  id: string;
  at: string;
  agent: string;
  type: "bug" | "observation" | "needs_review";
  title: string;
  hash?: string;
  page?: string;
  element?: string;
  severity?: "Critical" | "High" | "Medium" | "Low";
  priority?: "P1" | "P2" | "P3" | "P4";
  stepsToReproduce?: string[];
  expected?: string;
  actual?: string;
  environment?: string;
  reproduced?: "yes" | "no" | "intermittent";
  evidence?: { kind: string; path: string; caption?: string }[];
  fixHint?: string;
  updates?: string;
  duplicateOf?: string;
  reviewedBy?: string;
  reviewNote?: string;
  onBase?: "reproduces" | "does not reproduce" | "not checked";
}

/** The video witness's ruling is applied by code (witness.ts), so it carries the same weight as a Reviewer's. */
export const isAuthority = (agent: string) => agent === "lead" || agent === "video-witness" || /^reviewer(-\d+)?$/.test(agent);

const JUDGED = ["type", "severity", "priority", "duplicateOf", "reviewedBy", "reviewNote", "onBase"] as const;
const RANK: Record<string, number> = { observation: 0, needs_review: 1, bug: 2 };

/**
 * Latest state of each finding. Rules:
 * - Evidence from every update is kept (appended, de-duplicated by path).
 * - Once the Lead or Reviewer has judged a finding, testers' later updates
 *   cannot change its type, severity, priority or merge.
 * - A tester cannot downgrade a bug to an observation; only the Lead or Reviewer can.
 * - Only the Lead or Reviewer can say a bug was already on the base branch (PR runs).
 */
export function mergeBoard<E extends BoardEntry>(entries: E[]) {
  const map = new Map<string, E & { judged?: boolean; agents?: string[] }>();
  for (let e of entries) {
    const prev = map.get(e.id);
    const auth = isAuthority(e.agent);
    // Whether a bug was already on the base branch decides a PR verdict, so only the Lead or Reviewer says so.
    if (!auth && e.onBase !== undefined) { e = { ...e }; delete (e as BoardEntry).onBase; }
    if (!prev) { map.set(e.id, { ...e, agents: [e.agent], judged: auth }); continue; }
    const next: E & { judged?: boolean; agents?: string[] } = { ...prev, ...e };
    if (!auth) {
      for (const k of JUDGED) if (prev.judged || e[k] === undefined) (next as Record<string, unknown>)[k] = prev[k];
      if (!prev.judged && RANK[e.type] < RANK[prev.type]) next.type = prev.type;
      next.agent = prev.agent; // keep the original finder
    }
    const seen = new Set<string>();
    next.evidence = [...(prev.evidence ?? []), ...(e.evidence ?? [])].filter((x) => !seen.has(x.path) && seen.add(x.path));
    next.judged = prev.judged || auth;
    next.agents = [...new Set([...(prev.agents ?? []), e.agent])];
    map.set(e.id, next);
  }
  return [...map.values()];
}

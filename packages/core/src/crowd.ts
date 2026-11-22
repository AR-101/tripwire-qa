// The user crowd: 5 to 50 cheap persona agents each try to reach one real goal through the guarded
// browser. Code counts what happened (reached the goal, gave up, got stuck, ran out of budget) and
// where, so the report can say "7 of 20 gave up at /checkout, 6 of them on a phone". The model
// never writes the numbers. Why a user stopped is shown as its own words, labelled as opinion.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { TripwireConfig } from "./config.ts";

export const CROWD_FILE = "crowd.json";

export const CrowdMilestone = z.object({
  name: z.string().min(2),
  url: z.string().optional().describe("a regular expression tested against the path and query, like ^/checkout"),
  text: z.string().optional().describe("text that must be on the page, like Booking confirmed"),
}).refine((m) => m.url || m.text, "a milestone needs url or text");
export const CrowdGoal = z.object({
  name: z.string().min(3).describe("what the user is trying to do, in plain words"),
  start: z.string().optional().describe("path to start from (default: the target's home page)"),
  milestones: z.array(CrowdMilestone).default([]).describe("checkpoints on the way; the last one means the goal was really reached"),
});
export type CrowdGoalT = z.infer<typeof CrowdGoal>;
export type CrowdMilestoneT = z.infer<typeof CrowdMilestone>;

/** reached: got there (verified by the last milestone when the goal has milestones, else the user's own claim). */
export type CrowdOutcome = "reached" | "gave_up" | "stuck" | "out_of_budget" | "stopped" | "error";

export interface CrowdUser {
  id: string;
  persona: string;
  device: string;
  outcome: CrowdOutcome;
  /** true when code saw the last milestone; false when the user said "done" but the page disagreed; null when the goal has no milestones. */
  verified: boolean | null;
  steps: number;
  patience: number;
  /** The last page the user was on, as a path. */
  where: string;
  milestones: string[];
  /** The user's own words (why it gave up, or what it says it did). Opinion, not evidence. */
  said?: string;
  evidence: string[];
  costUsd: number;
}

export interface CrowdResult {
  goal: CrowdGoalT;
  seed: number | string;
  target: string;
  users: CrowdUser[];
  counts: Record<CrowdOutcome, number>;
  /** How many users reached each milestone, in order. */
  funnel: { milestone: string; reached: number }[];
  byPersona: { persona: string; users: number; reached: number }[];
  /** Places where users who did not reach the goal ended up, most common first. */
  stuckAt: { where: string; users: string[]; outcomes: Partial<Record<CrowdOutcome, number>>; evidence: string[] }[];
  comparison?: CrowdComparison;
}

/** The goal a crowd chases: one from the config by name, or free text with no milestones. */
export function resolveGoal(cfg: TripwireConfig, goal: string | undefined): CrowdGoalT {
  const goals = (cfg.crowd?.goals ?? []).map((g) => CrowdGoal.parse(g));
  if (!goal) {
    if (goals[0]) return goals[0];
    if (cfg.criticalFlows?.[0]) return { name: cfg.criticalFlows[0], milestones: [] };
    throw new Error("A crowd needs a goal. Pass --goal \"book a court and pay\", or add crowd.goals to tripwire.config.ts.");
  }
  const named = goals.find((g) => g.name.toLowerCase() === goal.toLowerCase());
  return named ?? { name: goal, milestones: [] };
}

const OUTCOMES: CrowdOutcome[] = ["reached", "gave_up", "stuck", "out_of_budget", "stopped", "error"];

/** A path with ids folded, so /bookings/1021 and /bookings/1022 count as the same place. */
export function placeOf(url: string): string {
  try { const u = new URL(url); return u.pathname.replace(/\/\d+(?=\/|$)/g, "/:id") || "/"; } catch { return url || "(no page)"; }
}

/** Has this page hit the milestone? */
export function milestoneHit(m: CrowdMilestoneT, url: string, text: string): boolean {
  if (m.url) {
    let path = url;
    try { const u = new URL(url); path = u.pathname + u.search; } catch { /* keep as is */ }
    try { if (!new RegExp(m.url).test(path)) return false; } catch { return false; }
  }
  if (m.text && !text.toLowerCase().includes(m.text.toLowerCase())) return false;
  return true;
}

/**
 * What one user's run comes to. `said` is what the user called (crowd.done or crowd.give_up), if
 * anything; `status` is how its agent ended. A user that claims the goal while the last milestone
 * was never seen is not counted as reached.
 */
export function outcomeOf(input: { said?: "done" | "gave_up"; status: string; goal: CrowdGoalT; milestones: string[]; overBudget?: boolean }): { outcome: CrowdOutcome; verified: boolean | null } {
  const last = input.goal.milestones.at(-1)?.name;
  const sawLast = last ? input.milestones.includes(last) : null;
  if (sawLast) return { outcome: "reached", verified: true };
  if (input.overBudget || input.status === "budget") return { outcome: "out_of_budget", verified: sawLast };
  if (input.said === "done") return last ? { outcome: "stuck", verified: false } : { outcome: "reached", verified: null };
  if (input.said === "gave_up") return { outcome: "gave_up", verified: sawLast };
  if (input.status === "stopped") return { outcome: "stopped", verified: sawLast };
  if (input.status === "failed" || input.status === "refused") return { outcome: "error", verified: sawLast };
  return { outcome: "stuck", verified: sawLast };
}

export function summarize(goal: CrowdGoalT, seed: number | string, target: string, users: CrowdUser[]): CrowdResult {
  const counts = Object.fromEntries(OUTCOMES.map((o) => [o, users.filter((u) => u.outcome === o).length])) as Record<CrowdOutcome, number>;
  const personas = [...new Set(users.map((u) => u.persona))];
  const lost = users.filter((u) => u.outcome === "gave_up" || u.outcome === "stuck");
  const places = [...new Set(lost.map((u) => u.where))];
  return {
    goal, seed, target, users, counts,
    funnel: goal.milestones.map((m) => ({ milestone: m.name, reached: users.filter((u) => u.milestones.includes(m.name)).length })),
    byPersona: personas.map((p) => ({ persona: p, users: users.filter((u) => u.persona === p).length, reached: users.filter((u) => u.persona === p && u.outcome === "reached").length })).sort((a, b) => a.persona.localeCompare(b.persona)),
    stuckAt: places.map((where) => {
      const here = lost.filter((u) => u.where === where);
      const outcomes: Partial<Record<CrowdOutcome, number>> = {};
      for (const u of here) outcomes[u.outcome] = (outcomes[u.outcome] ?? 0) + 1;
      return { where, users: here.map((u) => u.id), outcomes, evidence: here.flatMap((u) => u.evidence).slice(0, 6) };
    }).sort((a, b) => b.users.length - a.users.length || a.where.localeCompare(b.where)),
  };
}

export const crowdLine = (r: CrowdResult) => `${r.counts.reached} of ${r.users.length} reached the goal`;

export interface CrowdComparison {
  base: { target: string; users: number; reached: number; run?: string };
  head: { target: string; users: number; reached: number };
  delta: number;
  byPersona: { persona: string; base: string; head: string; delta: number }[];
  funnel: { milestone: string; base: number; head: number }[];
  /** People who reached the goal on base and not on head, by user id (same seed, so same persona). */
  lost: string[];
  gained: string[];
  warning?: string;
}

/** Base against head, same seed. Raw counts, and a warning when the crowd is too small to read much into. */
export function compareCrowds(base: CrowdResult, head: CrowdResult, baseRun?: string): CrowdComparison {
  const reached = (r: CrowdResult) => new Set(r.users.filter((u) => u.outcome === "reached").map((u) => u.id));
  const b = reached(base), h = reached(head);
  const personas = [...new Set([...base.byPersona, ...head.byPersona].map((p) => p.persona))].sort();
  const row = (r: CrowdResult, p: string) => r.byPersona.find((x) => x.persona === p) ?? { users: 0, reached: 0 };
  const n = Math.min(base.users.length, head.users.length);
  const sameSeed = String(base.seed) === String(head.seed);
  return {
    base: { target: base.target, users: base.users.length, reached: b.size, ...(baseRun ? { run: baseRun } : {}) },
    head: { target: head.target, users: head.users.length, reached: h.size },
    delta: h.size - b.size,
    byPersona: personas.map((p) => ({ persona: p, base: `${row(base, p).reached} of ${row(base, p).users}`, head: `${row(head, p).reached} of ${row(head, p).users}`, delta: row(head, p).reached - row(base, p).reached })),
    funnel: head.funnel.map((f) => ({ milestone: f.milestone, base: base.funnel.find((x) => x.milestone === f.milestone)?.reached ?? 0, head: f.reached })),
    lost: [...b].filter((id) => !h.has(id)).sort(),
    gained: [...h].filter((id) => !b.has(id)).sort(),
    ...(!sameSeed ? { warning: "The two crowds were dealt from different seeds, so they are not the same users. Compare with care." }
      : n < 10 ? { warning: `Only ${n} users a side. A difference of one or two users can be chance: run a bigger crowd before deciding anything on it.` } : {}),
  };
}

export function writeCrowd(dir: string, r: CrowdResult) { writeFileSync(join(dir, CROWD_FILE), JSON.stringify(r, null, 2)); }
export function readCrowd(dir: string): CrowdResult | null {
  try { return existsSync(join(dir, CROWD_FILE)) ? JSON.parse(readFileSync(join(dir, CROWD_FILE), "utf8")) as CrowdResult : null; } catch { return null; }
}

const LABEL: Record<CrowdOutcome, string> = { reached: "Reached the goal", gave_up: "Gave up", stuck: "Got stuck", out_of_budget: "Ran out of budget", stopped: "Stopped", error: "Error" };
export const outcomeLabel = (o: CrowdOutcome) => LABEL[o];

/** The crowd section of report.html. `esc` and `src` come from the report so links and escaping match the rest. */
export function crowdHtml(r: CrowdResult, esc: (s: string) => string, src: (path: string) => string): string {
  const n = r.users.length;
  const bar = (v: number) => `<span class="bar"><i style="width:${n ? Math.round((v / n) * 100) : 0}%"></i></span>`;
  const c = r.comparison;
  return `<section class="crowd"><h2>User crowd</h2>
<p><b>${r.counts.reached} of ${n}</b> simulated users reached the goal: <i>${esc(r.goal.name)}</i>. Each one is a different persona using the real product at ${esc(r.target)}. Seed <code>${esc(String(r.seed))}</code>.</p>
<div class="scroll"><table><thead><tr><th>Outcome</th><th>Users</th><th></th></tr></thead><tbody>${(Object.keys(LABEL) as CrowdOutcome[]).filter((o) => r.counts[o]).map((o) => `<tr><td>${LABEL[o]}</td><td>${r.counts[o]}</td><td>${bar(r.counts[o])}</td></tr>`).join("")}</tbody></table></div>
${r.funnel.length ? `<h4>Funnel</h4><div class="scroll"><table><thead><tr><th>Step</th><th>Users who got there</th><th></th></tr></thead><tbody>${r.funnel.map((f) => `<tr><td>${esc(f.milestone)}</td><td>${f.reached} of ${n}</td><td>${bar(f.reached)}</td></tr>`).join("")}</tbody></table></div><p class="muted">Each step is checked by Tripwire against the page address or its text, not taken from what a user says.</p>` : `<p class="muted">This goal has no milestones in tripwire.config.ts, so "reached" is each user's own claim. Add crowd.goals with milestones to have Tripwire check it.</p>`}
${r.stuckAt.length ? `<h4>Where users stopped</h4><div class="scroll"><table><thead><tr><th>Page</th><th>Users</th><th>How</th><th>Evidence</th></tr></thead><tbody>${r.stuckAt.map((s) => `<tr><td><code>${esc(s.where)}</code></td><td>${s.users.length} (${esc(s.users.join(", "))})</td><td>${esc(Object.entries(s.outcomes).map(([o, k]) => `${k} ${LABEL[o as CrowdOutcome].toLowerCase()}`).join(", "))}</td><td>${s.evidence.map((e, i) => `<a href="${src(e)}">shot ${i + 1}</a>`).join(" ") || "none"}</td></tr>`).join("")}</tbody></table></div>` : ""}
<h4>By persona</h4><div class="scroll"><table><thead><tr><th>Persona</th><th>Reached</th></tr></thead><tbody>${r.byPersona.map((p) => `<tr><td>${esc(p.persona)}</td><td>${p.reached} of ${p.users}</td></tr>`).join("")}</tbody></table></div>
${c ? `<h4>Before and after this change</h4><p><b>${c.base.reached} of ${c.base.users}</b> reached the goal on the base build, <b>${c.head.reached} of ${c.head.users}</b> on the head build (${c.delta > 0 ? "+" : ""}${c.delta}).${c.lost.length ? ` Users who made it before and not now: ${esc(c.lost.join(", "))}.` : ""}${c.gained.length ? ` Users who make it now and did not before: ${esc(c.gained.join(", "))}.` : ""}</p>${c.warning ? `<p class="note">${esc(c.warning)}</p>` : ""}
<div class="scroll"><table><thead><tr><th>Persona</th><th>Base</th><th>Head</th><th>Change</th></tr></thead><tbody>${c.byPersona.map((p) => `<tr><td>${esc(p.persona)}</td><td>${esc(p.base)}</td><td>${esc(p.head)}</td><td>${p.delta > 0 ? "+" : ""}${p.delta}</td></tr>`).join("")}</tbody></table></div>` : ""}
<h4>Every user</h4><div class="scroll"><table><thead><tr><th>User</th><th>Persona</th><th>Outcome</th><th>Steps</th><th>Last page</th><th>In its own words (opinion, not evidence)</th></tr></thead><tbody>${r.users.map((u) => `<tr><td>${esc(u.id)}</td><td>${esc(u.persona)}<br><span class="muted">${esc(u.device)}</span></td><td>${LABEL[u.outcome]}${u.outcome === "stuck" && u.verified === false && u.said ? " <span class=\"muted\">(said done, the page disagreed)</span>" : ""}</td><td>${u.steps} of ${u.patience}</td><td><code>${esc(u.where)}</code></td><td>${u.said ? esc(u.said) : "<span class=\"muted\">said nothing</span>"}</td></tr>`).join("")}</tbody></table></div>
<p class="muted">A crowd this size is a signal, not a statistic. Tripwire counted every number here from what the users did; the last column is what the model said about it.</p>
</section>`;
}

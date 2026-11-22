// The Fix Guide arena (opt-in, Critical bugs only, needs the product's repo). Three agents each
// propose a fix with a different approach, each attacks another's proposal, and a judge scores
// them on a written rubric. Code picks the winner (a fatal proposal never wins) and it becomes
// the bug's Fix Guide, listing the attacks it survived. It costs about seven model runs per bug,
// which is why it is off unless asked for.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { FIX_RUBRIC, pickWinner, total } from "./arena/rubric.ts";
import type { LLMProvider } from "./llm/types.ts";
import { gitTools } from "./pr/git.ts";
import { agentContext, runAgent, type AgentEvent, type RunHandle } from "./runner.ts";

export const FIX_ARENA_FILE = "fix-arena.json";
export const FIX_ARENA_MAX_BUGS = 3;

export const FixProposal = z.object({
  whereToLook: z.string().min(5).describe("the file and function, as read from the repo"),
  why: z.string().min(10).describe("why this is the cause, tied to the evidence"),
  suggestedChange: z.string().min(10).describe("one concrete change, not a rewrite"),
  retest: z.string().min(10).describe("the exact check that proves the fix, with expected values"),
  confidence: z.enum(["low", "medium", "high"]),
});
export type FixProposalT = z.infer<typeof FixProposal>;

const Attacks = z.object({ attacks: z.array(z.object({ level: z.enum(["FATAL", "MAJOR", "MINOR"]), title: z.string().min(5).max(120), problem: z.string().min(10).max(700) })).max(3).default([]) });
const Verdict = z.object({
  entries: z.array(z.object({
    id: z.string(),
    scores: z.object({ correctness: z.number().min(0).max(10), safety: z.number().min(0).max(10), specificity: z.number().min(0).max(10), retest: z.number().min(0).max(10) }),
    fatal: z.boolean().describe("true only for a flaw you checked in the code that makes this fix wrong or harmful"),
    survived: z.array(z.string()).default([]).describe("attacks on this proposal that turned out wrong, in a few words each"),
  })).min(1),
  reason: z.string().min(10).describe("one sentence: the decisive difference"),
});

/** How each proposer approaches the fix. The bug and the evidence are the same for all three. */
export const FIX_CARDS = [
  { id: "smallest", name: "Smallest change", how: "Find the one line or condition that is wrong and change only that. If a bigger change is tempting, say why it is not needed." },
  { id: "root-cause", name: "Root cause", how: "Ask why the bad value or state can exist at all, and fix it where it is first created, not where it shows." },
  { id: "guard-the-edges", name: "Guard the edges", how: "Assume the same mistake exists in sibling code paths. Fix this one and name every other place that needs the same guard." },
] as const;

export interface FixArenaEntry { id: string; card: string; proposal: FixProposalT; attacks: { level: string; title: string; problem: string; by: string }[]; total: number; fatal: boolean; survived: string[] }
export interface FixArenaRecord { findingId: string; winner: string | null; reason: string; entries: FixArenaEntry[] }
export type FixArenaStore = Record<string, FixArenaRecord>;

export function readFixArena(dir: string): FixArenaStore {
  try { return existsSync(join(dir, FIX_ARENA_FILE)) ? JSON.parse(readFileSync(join(dir, FIX_ARENA_FILE), "utf8")) as FixArenaStore : {}; } catch { return {}; }
}

export interface FixArenaDeps {
  run: RunHandle;
  repo: string;
  /** The commit to read (a PR's head, or HEAD). */
  ref: string;
  proposer: () => LLMProvider;
  judge: () => LLMProvider;
  onEvent?: (e: AgentEvent) => void;
}

interface BugForFix { id: string; title: string; severity?: string; page?: string; element?: string; stepsToReproduce?: string[]; expected?: string; actual?: string; evidence?: { path: string }[]; fixHint?: string }

/** One arena for one bug. Returns the record; the caller stores the winner as the Fix Guide. */
export async function fixArena(deps: FixArenaDeps, bug: BugForFix): Promise<FixArenaRecord> {
  const read = gitTools(deps.repo, deps.ref, deps.ref).filter((t) => ["git.files", "git.read", "git.grep"].includes(t.name));
  const claim = [
    `Bug ${bug.id} (${bug.severity ?? "no severity"}): ${bug.title}`,
    `Page: ${bug.page ?? "?"}${bug.element ? `, element: ${bug.element}` : ""}`,
    `Steps: ${(bug.stepsToReproduce ?? []).map((s, i) => `${i + 1}. ${s}`).join(" ")}`,
    `Expected: ${bug.expected ?? "?"}`,
    `Actual: ${bug.actual ?? "?"}`,
    bug.fixHint ? `The finder's hint: ${bug.fixHint}` : "",
  ].filter(Boolean).join("\n");
  const rules = "You can read the product's code with git.files, git.read and git.grep. Read before you claim: name only files and functions you actually opened. You cannot run or change anything.";
  const run = async <S extends z.ZodType>(id: string, task: string, schema: S, model: LLMProvider, steps: number) => {
    try {
      const r = await runAgent(deps.run, { id, system: `You are part of a Fix Guide arena in Tripwire QA. ${rules}`, task, model, tools: read, stepBudget: steps, outputSchema: schema, context: agentContext(deps.run, id), onEvent: deps.onEvent });
      return r.output as z.infer<S> | undefined;
    } catch { return undefined; }
  };

  // 1. Propose: same bug, three approaches.
  const proposals = await Promise.all(FIX_CARDS.map(async (card, i) => {
    const id = `fix-${bug.id}-${"abc"[i]}`;
    const p = await run(id, `Propose a fix for this confirmed bug.\n\n${claim}\n\nYour approach: ${card.name}. ${card.how}\nOther agents are proposing fixes with other approaches. Yours will be attacked by one of them and scored by a judge on: would it stop the bug, does it avoid breaking nearby behaviour, does it name the exact place and change, does it say how to retest.`, FixProposal, deps.proposer(), 12);
    return p ? { id, card: card.name, proposal: p } : undefined;
  }));
  const live = proposals.filter((p): p is NonNullable<typeof p> => !!p);
  if (!live.length) return { findingId: bug.id, winner: null, reason: "No agent produced a fix proposal.", entries: [] };

  const show = (p: FixProposalT) => `Where to look: ${p.whereToLook}\nWhy: ${p.why}\nSuggested change: ${p.suggestedChange}\nRetest: ${p.retest}`;
  // 2. Attack: each proposal is attacked by the next proposer round the table.
  const attacks = await Promise.all(live.map(async (target, i) => {
    if (live.length < 2) return [];
    const attacker = live[(i + live.length - 1) % live.length];
    const a = await run(`${attacker.id}-attack`, `Another agent proposed this fix for the bug below. Attack it: check the code it names and find what is wrong. Would it not stop the bug (FATAL)? Would it break something else (FATAL or MAJOR)? Is the place or the change vague or wrong (MAJOR)? Is the retest weak (MINOR)? At most 3 attacks, strongest first, each one checkable. If you find nothing wrong after reading the code, return no attacks.\n\n${claim}\n\nThe proposal:\n${show(target.proposal)}`, Attacks, deps.proposer(), 8);
    return (a?.attacks ?? []).map((x) => ({ ...x, by: attacker.id }));
  }));

  // 3. Judge: scores every proposal; code does the arithmetic and picks.
  const names = live.map((_, i) => "XYZ"[i]);
  const verdict = await run(`fix-${bug.id}-judge`, [
    `Judge these fix proposals for one confirmed bug. Read the code each one names before you score it, and check every attack yourself.`,
    claim,
    ...live.map((p, i) => `Proposal ${names[i]}:\n${show(p.proposal)}\nAttacks on it:\n${attacks[i].length ? attacks[i].map((a, n) => `${n + 1}. [${a.level}] ${a.title}: ${a.problem}`).join("\n") : "none"}`),
    `Score each proposal 0 to 10 on:\n${FIX_RUBRIC.criteria.map((c) => `- ${c.id} (weight ${c.weight}): ${c.question}`).join("\n")}\nSet fatal only for a flaw you verified in the code. List the attacks each proposal survived (the ones that were wrong). Use the ids ${names.join(", ")}. You do not know which approach produced which proposal.`,
  ].join("\n\n"), Verdict, deps.judge(), 12);

  const scoredIds = new Set<string>();
  const entries: FixArenaEntry[] = live.map((p, i) => {
    const v = verdict?.entries.find((e) => e.id.trim().toUpperCase() === names[i]);
    const t = v ? total(FIX_RUBRIC, v.scores) : { total: 0, problems: ["not scored"] };
    if (v && !t.problems.length) scoredIds.add(p.id);
    return { id: p.id, card: p.card, proposal: p.proposal, attacks: attacks[i], total: t.problems.length ? 0 : t.total, fatal: v ? v.fatal : true, survived: v?.survived ?? [] };
  });
  const winner = pickWinner(entries.filter((e) => scoredIds.has(e.id)).map((e) => ({ id: e.id, total: e.total, fatal: e.fatal })));
  if (!verdict || !winner) return { findingId: bug.id, winner: null, reason: "The judge did not score the proposals, so the bug keeps its ordinary Fix Guide.", entries };
  if (winner.fatal) return { findingId: bug.id, winner: null, reason: `Every proposal had a verified flaw, so none became the Fix Guide. ${verdict.reason}`, entries };
  return { findingId: bug.id, winner: winner.id, reason: verdict.reason, entries };
}

export function saveFixArena(dir: string, rec: FixArenaRecord) {
  const store = readFixArena(dir);
  store[rec.findingId] = rec;
  writeFileSync(join(dir, FIX_ARENA_FILE), JSON.stringify(store, null, 2));
}

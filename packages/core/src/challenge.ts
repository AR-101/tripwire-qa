// The bug challenge round. Before a serious bug counts as confirmed it has to survive an attack:
//   1. a Skeptic attacks the finding (FATAL, MAJOR or MINOR, each one checkable),
//   2. a Defender answers every attack: concede, or rebut with fresh tool evidence,
//   3. the Reviewer re-runs the bug, scores it on a written rubric and rules on each rebuttal.
// Code, not a model, decides the outcome (arena/rubric.ts). Everything is appended to
// <run>/challenges.jsonl, so both modes and the dashboard read the same record.
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { boardState, postFinding } from "./board.ts";
import { CHALLENGE_RUBRIC, judgeChallenge, type Attack, type ChallengeOutcome, type Scores } from "./arena/rubric.ts";

export const CHALLENGE_FILE = "challenges.jsonl";
export type ChallengePolicy = "serious" | "all" | "off";
export const MAX_ATTACKS = 5;

export const AttackInput = z.object({
  level: z.enum(["FATAL", "MAJOR", "MINOR"]).describe("FATAL: if true this is not a bug at all. MAJOR: a real gap in the claim (wrong severity, thin evidence). MINOR: worth fixing in the write-up."),
  title: z.string().min(5).max(120),
  problem: z.string().min(15).max(900).describe("what is wrong and how to check it: the exact step, value or page"),
});
export const AnswerInput = z.object({
  n: z.number().int().min(1).describe("the attack number"),
  decision: z.enum(["concede", "rebut"]),
  answer: z.string().min(10).max(900),
  evidence: z.array(z.string()).default([]).describe("run-relative paths of fresh evidence. A rebuttal needs at least one."),
});
export const RulingInput = z.object({ n: z.number().int().min(1), state: z.enum(["rebutted", "standing"]).describe("rebutted only if the rebuttal is actually right and its evidence shows it") });

type Line =
  | { kind: "attack"; findingId: string; at: string; by: string; attacks: z.infer<typeof AttackInput>[]; none?: string }
  | { kind: "defense"; findingId: string; at: string; by: string; answers: z.infer<typeof AnswerInput>[] }
  | { kind: "verdict"; findingId: string; at: string; by: string; reproduced: boolean; freshEvidence: string[]; scores: Scores; rulings: z.infer<typeof RulingInput>[]; reason: string; outcome: ChallengeOutcome }
  | ({ kind: "witness"; findingId: string; at: string; by: string } & WitnessRecord);

/** Gemini's reading of a bug's clip: does the video really show the bug, and when. */
export interface WitnessRecord {
  model: string;
  clip?: string;
  /** confirms: the clip shows it; contradicts: the clip shows the opposite; unclear: cannot tell; no-clip: nothing to watch. */
  result: "confirms" | "contradicts" | "unclear" | "no-clip";
  /** Seconds into the clip where the bug is on screen. */
  second?: number | null;
  saw: string;
  confidence?: "low" | "medium" | "high";
}

export interface ChallengeState {
  findingId: string;
  phase: "attacked" | "defended" | "judged";
  attacks: Attack[];
  noAttacks?: string;
  outcome?: ChallengeOutcome;
  scores?: Scores;
  judgedBy?: string;
  reason?: string;
  witness?: WitnessRecord;
}

function lines(dir: string): Line[] {
  const f = join(dir, CHALLENGE_FILE);
  return existsSync(f) ? readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Line) : [];
}
export const appendChallenge = (dir: string, line: Line) => append(dir, line);
const append = (dir: string, line: Line) => appendFileSync(join(dir, CHALLENGE_FILE), JSON.stringify(line) + "\n");

/** Where every challenged finding stands. */
export function challengeState(dir: string): Map<string, ChallengeState> {
  const map = new Map<string, ChallengeState>();
  for (const l of lines(dir)) {
    if (l.kind === "attack") {
      const prev = map.get(l.findingId);
      const start = prev?.attacks.length ?? 0;
      const attacks: Attack[] = [...(prev?.attacks ?? []), ...l.attacks.map((a, i) => ({ n: start + i + 1, level: a.level, title: a.title, problem: a.problem, by: l.by, state: "open" as const }))].slice(0, MAX_ATTACKS);
      map.set(l.findingId, { findingId: l.findingId, phase: "attacked", attacks, noAttacks: l.none ?? prev?.noAttacks });
    } else if (l.kind === "defense") {
      const s = map.get(l.findingId);
      if (!s) continue;
      for (const a of l.answers) {
        const t = s.attacks.find((x) => x.n === a.n);
        if (t) Object.assign(t, { state: a.decision === "rebut" ? "rebutted" : "conceded", answer: a.answer, answeredBy: l.by, evidence: a.evidence });
      }
      if (s.phase === "attacked") s.phase = "defended";
    } else if (l.kind === "witness") {
      const s = map.get(l.findingId);
      if (!s) continue;
      const { kind: _k, findingId: _f, at: _a, by: _b, ...w } = l;
      s.witness = w;
      // A clip that clearly shows the opposite of the claim sinks the bug, whatever the Reviewer scored.
      if (w.result === "contradicts" && s.outcome?.survived) s.outcome = { ...s.outcome, survived: false, reason: `The video witness (${w.model}) watched the clip and it does not show the bug: ${w.saw}` };
    } else {
      const s = map.get(l.findingId) ?? { findingId: l.findingId, phase: "judged" as const, attacks: [] };
      for (const r of l.rulings) { const t = s.attacks.find((x) => x.n === r.n); if (t && t.state === "rebutted") t.state = r.state; }
      Object.assign(s, { phase: "judged", outcome: l.outcome, scores: l.scores, judgedBy: l.by, reason: l.reason });
      map.set(l.findingId, s);
    }
  }
  return map;
}

const SERIOUS = new Set(["Critical", "High"]);
/** Does this finding have to survive a challenge before it counts? */
export const needsChallenge = (f: { type: string; severity?: string; duplicateOf?: string }, policy: ChallengePolicy) =>
  policy !== "off" && f.type === "bug" && !f.duplicateOf && (policy === "all" || SERIOUS.has(f.severity ?? ""));

export interface ChallengeSummary { survived: string[]; failed: string[]; notChallenged: string[] }
/** For the verdict: which bugs survived, which were thrown out, and which never got their challenge. */
export function challengeSummary(dir: string, policy: ChallengePolicy): ChallengeSummary {
  const state = challengeState(dir);
  const out: ChallengeSummary = { survived: [], failed: [], notChallenged: [] };
  for (const f of boardState(dir)) {
    const s = state.get(f.id);
    if (s?.outcome) { (s.outcome.survived ? out.survived : out.failed).push(f.id); continue; }
    if (needsChallenge(f, policy)) out.notChallenged.push(f.id);
  }
  return out;
}

function finding(dir: string, id: string) {
  const f = boardState(dir).find((e) => e.id === id);
  if (!f) throw new Error(`No finding ${id} on the board.`);
  return f;
}
const evidenceExists = (dir: string, p: string) => existsSync(join(dir, p)) || existsSync(p);

export function attackFinding(dir: string, by: string, findingId: string, attacks: z.infer<typeof AttackInput>[], none?: string) {
  const f = finding(dir, findingId);
  if (f.agent === by) throw new Error("You filed this finding, so you cannot attack it. Another agent does that.");
  const s = challengeState(dir).get(findingId);
  if (s?.phase === "judged") throw new Error(`${findingId} has already been judged.`);
  if (!attacks.length && !none) throw new Error("Give at least one attack, or say in `none` why you found nothing to attack after checking.");
  const room = MAX_ATTACKS - (s?.attacks.length ?? 0);
  if (attacks.length > room) throw new Error(`${findingId} can take ${room} more attack${room === 1 ? "" : "s"} (at most ${MAX_ATTACKS}). Keep the strongest.`);
  append(dir, { kind: "attack", findingId, at: new Date().toISOString(), by, attacks, ...(none ? { none } : {}) });
  return challengeState(dir).get(findingId)!;
}

export function defendFinding(dir: string, by: string, findingId: string, answers: z.infer<typeof AnswerInput>[]) {
  finding(dir, findingId);
  const s = challengeState(dir).get(findingId);
  if (!s) throw new Error(`${findingId} has not been attacked, so there is nothing to defend.`);
  if (s.phase === "judged") throw new Error(`${findingId} has already been judged.`);
  for (const a of answers) {
    const t = s.attacks.find((x) => x.n === a.n);
    if (!t) throw new Error(`${findingId} has no attack ${a.n}. It has ${s.attacks.length}.`);
    if (t.by === by) throw new Error("You wrote that attack, so you cannot answer it.");
    if (a.decision === "rebut") {
      if (!a.evidence.length) throw new Error(`Attack ${a.n}: a rebuttal needs fresh evidence (a screenshot, a saved response). Re-run the step and attach it, or concede.`);
      const missing = a.evidence.find((p) => !evidenceExists(dir, p));
      if (missing) throw new Error(`Attack ${a.n}: evidence file not found: ${missing}.`);
    }
  }
  append(dir, { kind: "defense", findingId, at: new Date().toISOString(), by, answers });
  return challengeState(dir).get(findingId)!;
}

export interface JudgeInput { reproduced: boolean; freshEvidence: string[]; scores: Scores; rulings: z.infer<typeof RulingInput>[]; reason: string; severity?: "Critical" | "High" | "Medium" | "Low" }

/**
 * The Reviewer's ruling. Code works out the outcome, then writes it to the board: a bug that
 * survived is confirmed with the fresh evidence; one that did not becomes needs_review with the
 * reason, so a person can still look at it but it never counts as confirmed.
 */
export function judgeFinding(dir: string, by: string, findingId: string, input: JudgeInput) {
  const f = finding(dir, findingId);
  const s = challengeState(dir).get(findingId);
  if (!s) throw new Error(`${findingId} has not been attacked yet. The Skeptic goes first.`);
  if (s.phase === "judged") throw new Error(`${findingId} has already been judged.`);
  const missing = input.freshEvidence.find((p) => !evidenceExists(dir, p));
  if (missing) throw new Error(`Evidence file not found: ${missing}.`);
  const old = new Set((f.evidence ?? []).map((e) => e.path));
  const fresh = input.freshEvidence.filter((p) => !old.has(p));
  const attacks = s.attacks.map((a) => {
    const r = input.rulings.find((x) => x.n === a.n);
    // A rebuttal the judge did not rule on does not count as beaten.
    return a.state === "rebutted" ? { ...a, state: r?.state === "rebutted" ? ("rebutted" as const) : ("standing" as const) } : a;
  });
  const outcome = judgeChallenge({ scores: input.scores, attacks, reproduced: input.reproduced, freshEvidence: fresh.length }, CHALLENGE_RUBRIC);
  const rulings = attacks.filter((a) => a.state === "rebutted" || a.state === "standing").map((a) => ({ n: a.n, state: a.state as "rebutted" | "standing" }));
  append(dir, { kind: "verdict", findingId, at: new Date().toISOString(), by, reproduced: input.reproduced, freshEvidence: fresh, scores: input.scores, rulings, reason: input.reason, outcome });
  const kind = (p: string) => (/\.(png|jpe?g)$/i.test(p) ? "screenshot" : /\.webm$/i.test(p) ? "video" : /\.zip$/i.test(p) ? "trace" : "http");
  postFinding(dir, {
    agent: by, updates: findingId, reviewedBy: by,
    type: outcome.survived ? "bug" : "needs_review",
    ...(input.severity ? { severity: input.severity } : {}),
    reproduced: input.reproduced ? "yes" : "no",
    evidence: fresh.map((p) => ({ kind: kind(p), path: p, caption: "Challenge round: fresh reproduction" })),
    reviewNote: `${outcome.survived ? "Survived the challenge" : "Did not survive the challenge"}. ${outcome.reason} ${input.reason}`.trim(),
  });
  return { findingId, survived: outcome.survived, total: outcome.total, reason: outcome.reason, standing: outcome.standing.map((a) => `${a.level}: ${a.title}`), beaten: outcome.beaten.map((a) => a.title) };
}

/** The finding and its challenge as the Skeptic, Defender and Reviewer read it. The finder is not named. */
export function challengeBrief(dir: string, ids: string[]): string {
  const state = challengeState(dir);
  return boardState(dir).filter((f) => ids.includes(f.id)).map((f) => {
    const s = state.get(f.id);
    return [
      `### ${f.id} (${f.severity ?? "no severity"}): ${f.title}`,
      `Page: ${f.page ?? "?"}${f.element ? `, element: ${f.element}` : ""}`,
      `Steps: ${(f.stepsToReproduce ?? []).map((x, i) => `${i + 1}. ${x}`).join(" ") || "(none written)"}`,
      `Expected: ${f.expected ?? "?"}`,
      `Actual: ${f.actual ?? "?"}`,
      `Evidence: ${(f.evidence ?? []).map((e) => e.path).join(", ") || "(none)"}`,
      ...(s?.attacks.length ? ["Attacks:", ...s.attacks.map((a) => `  ${a.n}. [${a.level}] ${a.title}: ${a.problem}${a.answer ? `\n     Answer (${a.state}): ${a.answer}${a.evidence?.length ? ` Evidence: ${a.evidence.join(", ")}` : ""}` : ""}`)] : s?.noAttacks ? [`The Skeptic found nothing to attack: ${s.noAttacks}`] : []),
    ].join("\n");
  }).join("\n\n");
}

export const RUBRIC_TEXT = CHALLENGE_RUBRIC.criteria.map((c) => `- ${c.id} (weight ${c.weight}): ${c.question}`).join("\n");

/**
 * The verdict a run may carry once the challenge round is taken into account. Claude Code mode
 * calls this when the Lead session finishes a run, so the rule is the same in both modes:
 * a serious bug that never got its challenge is not confirmed, and the run cannot come out Ready.
 */
export function verdictAfterChallenge(dir: string, policy: ChallengePolicy, said: string | undefined): { verdict: string | undefined; notes: string[]; notChallenged: string[] } {
  const sum = challengeSummary(dir, policy);
  const notes: string[] = [];
  if (policy === "off") return { verdict: said, notes, notChallenged: [] };
  const board = boardState(dir).filter((f) => !f.duplicateOf);
  const confirmedCritical = board.some((f) => f.type === "bug" && f.severity === "Critical" && !sum.notChallenged.includes(f.id));
  if (sum.failed.length) notes.push(`${sum.failed.length} finding${sum.failed.length === 1 ? "" : "s"} did not survive the challenge round and ${sum.failed.length === 1 ? "is" : "are"} listed under Needs review: ${sum.failed.join(", ")}.`);
  let verdict = said;
  if (sum.notChallenged.length) {
    notes.push(`${sum.notChallenged.length} serious finding${sum.notChallenged.length === 1 ? " was" : "s were"} never challenged (${sum.notChallenged.join(", ")}), so ${sum.notChallenged.length === 1 ? "it is" : "they are"} not confirmed and this verdict is not a release decision.`);
    if (!confirmedCritical) verdict = "Incomplete";
  }
  if (confirmedCritical && (verdict === "Ready" || verdict === "Ready with risks")) { notes.push(`Verdict changed from ${verdict} to Not ready: a confirmed Critical bug.`); verdict = "Not ready"; }
  return { verdict, notes, notChallenged: sum.notChallenged };
}

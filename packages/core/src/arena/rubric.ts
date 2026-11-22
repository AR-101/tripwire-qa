// Rubrics: the model gives 0 to 10 per criterion, code does the arithmetic and applies the rules.
// A judge never gets to say "confirmed" on its own word.
export interface Criterion { id: string; weight: number; question: string }
export interface Rubric { name: string; criteria: Criterion[]; pass: number }

/** For the bug challenge round: does this finding deserve to be called a confirmed bug? */
export const CHALLENGE_RUBRIC: Rubric = {
  name: "bug challenge",
  pass: 60,
  criteria: [
    { id: "reproduced", weight: 35, question: "Did it happen again when re-run from a clean start, with fresh tool evidence?" },
    { id: "evidence", weight: 30, question: "Does the evidence (screenshots, clip, responses) actually show the actual result claimed?" },
    { id: "impact", weight: 20, question: "Does the severity match what a real user or the business loses?" },
    { id: "steps", weight: 15, question: "Could a developer reproduce it from the written steps alone?" },
  ],
};

/** For the Fix Guide arena: which proposed fix should a developer start from? */
export const FIX_RUBRIC: Rubric = {
  name: "fix proposal",
  pass: 0,
  criteria: [
    { id: "correctness", weight: 35, question: "Would this change actually stop the bug, going by the evidence and the code shown?" },
    { id: "safety", weight: 25, question: "Does it avoid breaking nearby behaviour?" },
    { id: "specificity", weight: 25, question: "Does it name the file, the place and the change, with no guessing left?" },
    { id: "retest", weight: 15, question: "Does it say exactly how to check the fix worked?" },
  ],
};

export type Scores = Record<string, number>;

/** Weighted total out of 100. Missing or out-of-range scores count as 0 and are reported. */
export function total(rubric: Rubric, scores: Scores): { total: number; problems: string[] } {
  const problems: string[] = [];
  const sum = rubric.criteria.reduce((s, c) => s + c.weight, 0);
  let t = 0;
  for (const c of rubric.criteria) {
    const v = scores[c.id];
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 10) { problems.push(`${c.id} needs a score from 0 to 10`); continue; }
    t += v * c.weight;
  }
  return { total: Math.round((t / (sum * 10)) * 1000) / 10, problems };
}

export type AttackLevel = "FATAL" | "MAJOR" | "MINOR";
/** open: not answered yet. conceded: the defender agreed. rebutted: answered with evidence. standing: the judge found the rebuttal wrong. */
export type AttackState = "open" | "conceded" | "rebutted" | "standing";
export interface Attack { n: number; level: AttackLevel; title: string; problem: string; by: string; state: AttackState; answer?: string; answeredBy?: string; evidence?: string[] }

export interface ChallengeOutcome { survived: boolean; total: number; reason: string; standing: Attack[]; beaten: Attack[] }

/**
 * The rules, in order:
 * 1. Fatal: not reproduced with fresh tool evidence means not confirmed, whatever the score.
 * 2. A FATAL attack that was not beaten means not confirmed.
 * 3. Otherwise the weighted total must reach the rubric's pass mark.
 */
export function judgeChallenge(input: { scores: Scores; attacks: Attack[]; reproduced: boolean; freshEvidence: number }, rubric: Rubric = CHALLENGE_RUBRIC): ChallengeOutcome {
  const { total: t, problems } = total(rubric, input.scores);
  const standing = input.attacks.filter((a) => a.state !== "rebutted");
  const beaten = input.attacks.filter((a) => a.state === "rebutted");
  const out = (survived: boolean, reason: string): ChallengeOutcome => ({ survived, total: t, reason, standing, beaten });
  if (problems.length) return out(false, `The judge's scores are incomplete: ${problems.join("; ")}.`);
  if (!input.reproduced || input.freshEvidence < 1) return out(false, "It was not reproduced with fresh tool evidence, so it cannot be confirmed.");
  const fatal = standing.find((a) => a.level === "FATAL");
  if (fatal) return out(false, `A FATAL attack was not beaten: ${fatal.title}.`);
  if (t < rubric.pass) return out(false, `It scored ${t} of 100, under the pass mark of ${rubric.pass}.`);
  return out(true, `It scored ${t} of 100 and beat ${beaten.length} attack${beaten.length === 1 ? "" : "s"}.`);
}

/** Higher total wins; a fatal entry never beats one that is not; ties go to the earlier entry. */
export function pickWinner<T extends { id: string; total: number; fatal: boolean }>(entries: T[]): T | undefined {
  return [...entries].sort((a, b) => Number(a.fatal) - Number(b.fatal) || b.total - a.total)[0];
}

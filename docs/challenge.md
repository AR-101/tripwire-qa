# The bug challenge round

Before a serious bug counts as confirmed, it has to survive an attack. A Skeptic tries to knock it down, a Defender answers with fresh evidence, and a Reviewer re-runs the bug and scores it. Then code, not a model, decides the outcome from a written rubric. This page covers the roles, the rules, the cost, how to switch it on and off, and the commands Claude Code mode uses.

## Why it exists

A wrong bug report costs more than a missed bug. Send a developer after two bugs that are not bugs and they stop reading the report. So Tripwire makes every serious claim earn its place. A finding that survives its strongest attacks is worth more than one nobody questioned.

## The three roles

| Role | Who it is | What it may do |
|---|---|---|
| Skeptic | A strong-tier agent (Gemini Pro by default) with its own playbook, [`playbooks/skeptic.md`](../playbooks/skeptic.md) | Look at the product and attack findings. It cannot post findings, defend or judge. |
| Defender | A fresh agent that works from the finder's playbook (a functional tester's when the finder was not a browser tester) | Answer each attack: concede, or rebut with evidence it just produced. |
| Reviewer | The Reviewer, on the `reviewer` model | Re-run the bug from a clean start, rule on each rebuttal, give four scores. |

A few rules keep the roles honest, and code enforces them:

- Tripwire starts the Skeptic itself. The Lead cannot spawn one.
- An agent cannot attack a finding it filed, or answer an attack it wrote.
- The Skeptic and the Reviewer cannot defend. Only a Reviewer can judge.
- Nobody in the round is told which agent filed the bug.

## Attack levels

A finding takes at most 5 attacks. Each has a level, a short title and a problem that says what is wrong and how to check it.

| Level | Meaning |
|---|---|
| FATAL | If the attack is right, this is not a confirmed bug. |
| MAJOR | A real gap in the claim: wrong severity, thin evidence. |
| MINOR | The write-up should be fixed. |

If the Skeptic checks a finding and finds nothing wrong, it says so and lists what it checked. That is a good result, not a lazy one. The Reviewer still re-runs the bug.

## The rubric

The Reviewer scores each line from 0 to 10. Code does the arithmetic.

| Criterion | Weight | The question |
|---|---|---|
| `reproduced` | 35 | Did it happen again when re-run from a clean start, with fresh tool evidence? |
| `evidence` | 30 | Does the evidence actually show the actual result claimed? |
| `impact` | 20 | Does the severity match what a real user or the business loses? |
| `steps` | 15 | Could a developer reproduce it from the written steps alone? |

The total is out of 100. The pass mark is 60. Scores of 9, 8, 6 and 7 come to (9 x 35 + 8 x 30 + 6 x 20 + 7 x 15) / 10 = 78.

## The rules, in order

1. **Scores must be complete.** A missing score, or one outside 0 to 10, means not confirmed.
2. **No fresh reproduction, no bug.** If the Reviewer did not reproduce it, or attached no new evidence file, it is not confirmed, whatever the score. Evidence already on the finding does not count as fresh.
3. **A FATAL attack must be beaten.** Beaten means the Defender rebutted it with evidence and the Reviewer ruled the rebuttal right. A FATAL attack that was conceded, never answered, or rebutted badly sinks the bug. A rebuttal the Reviewer did not rule on counts as not beaten.
4. **The total must reach 60.**

Pass all four and the bug survives: it stays a bug, the fresh evidence is attached and the review note says "Survived the challenge". Fail one and it becomes `needs_review` with the reason, so a person can still look at it but it never counts as confirmed.

## The video witness

One more check runs after the Reviewer. For every serious bug that survived, Gemini watches the bug's clip (the half minute cut from the agents' session videos, see [Getting started](getting-started.md)) together with the claim: title, steps, expected and actual. It answers three things: does the video show the actual result, at which second, and what is on screen at that moment.

Code decides what the answer means:

| Gemini says | What happens |
|---|---|
| Yes, it shows the bug | The bug stays confirmed. The bug file and report card say what Gemini saw and link to that second of the clip. |
| No, with medium or high confidence | The clip shows the opposite of the claim, so the bug does not survive: it goes back to `needs_review` with Gemini's words. |
| Unclear, or no with low confidence | Noted on the bug, nothing changes. |
| No clip to watch | Noted, nothing changes. A missing video is never held against a bug. |

Only Gemini can watch video, so the witness runs when a Gemini model is set up (a `GEMINI_API_KEY`, or Vertex AI). It uses the strong model, Gemini Pro by default. A clip is a few thousand tokens, so it costs about a cent per bug. Turn it off with `witness: false` in `tripwire.config.ts`. Every answer is appended to `challenges.jsonl` as a `witness` line, and its cost shows under "video-witness" in the report's Team and cost table.

In Claude Code mode the Lead runs `pnpm tripwire report` (which cuts the clips) and then `pnpm -s tripwire board witness`.

## What "not challenged" does to a verdict

Sometimes the round does not finish: the budget runs out, or you press Stop. A bug that needed a challenge and never got one is "not challenged". For that bug:

- It is not confirmed. It gets no bug file and no card in the report.
- The run cannot come out Ready. The verdict becomes **Incomplete**, with a note naming the bug ids and saying the verdict is not a release decision.
- One exception: if a Critical bug is already confirmed, the verdict is **Not ready**. Bad news you can prove beats a shrug.

## Set the policy

| Value | Which bugs must survive |
|---|---|
| `serious` (default) | Critical and High |
| `all` | Every bug |
| `off` | None. Serious bugs get the single Reviewer pass instead. |

Duplicates are never challenged. Three ways to set it:

```ts
// tripwire.config.ts
challenge: "all",
```

```bash
pnpm tripwire run --challenge off
```

In the dashboard, New run has a **Challenge round** select for full, smoke and regression runs. Its first option keeps the project's setting.

Pull request runs do not use the round. They keep their base-branch check instead (see [PR testing](pr-testing.md)). Crowd runs do not use it either.

## What it costs

In App mode the round runs after the Lead has finished, in batches of up to four findings:

- one Skeptic per batch (8 steps plus 6 per finding);
- one Defender per kind of finder in the batch (10 steps plus 8 per finding), skipped for findings the Skeptic found nothing wrong with;
- one Reviewer per batch (8 steps plus 8 per finding).

So four serious bugs from one tester cost about three extra agent runs, not twelve. The Lead stops spawning at 85% of the budget, which leaves room for the round. The round's own agents keep going until the budget is fully spent. Whatever is left over at that point stays "not challenged".

## Where you see it

- **Run folder**: every attack, answer and ruling is appended to `challenges.jsonl`.
- **Bug files**: a survivor's file in `bugs/` gets a "Challenge round" section with its score, the attacks it beat and the points it conceded.
- **Report**: each bug card in `report.html` shows the same. Bugs that did not survive sit under "Waiting for review". Notes under the verdict list what was thrown out and what was never challenged.
- **Dashboard**: the bug page has a Challenge round panel with every attack and answer (see [Dashboard](dashboard.md)).
- **Terminal**: `tripwire run` prints `challenge round done: 2 survived, 1 thrown out`.

## A worked example

Say a tester files F-004, High: a discount code applies twice when you press Apply twice.

1. The Skeptic walks the steps and posts two attacks. Attack 1, FATAL: the second discount might be a second, valid code. Attack 2, MINOR: step 2 does not name the product.
2. The Defender re-runs it with one code, saves a screenshot of the doubled discount, and rebuts attack 1 with that file. It concedes attack 2.
3. The Reviewer reproduces the bug from a clean start, saves its own screenshot, rules attack 1 `rebutted`, and scores 9, 8, 6, 7.
4. Code checks the rules: reproduced with fresh evidence, no FATAL attack left standing, 78 of 100. F-004 survives.

Had the Defender conceded attack 1, rule 3 would have thrown the bug out, even at 78.

## Claude Code mode

The session is the Lead, so it runs the round with sub-agents and four commands. The `tripwire-run` skill has the steps. In short:

```bash
pnpm -s tripwire board challenge                 # who still owes a challenge (notChallenged)
pnpm -s tripwire board challenge F-004           # the claim, the attacks and the answers
pnpm -s tripwire board attack --as skeptic-1 --file attack.json
pnpm -s tripwire board defend --as functional-2 --file answers.json
pnpm -s tripwire board judge --as reviewer-1 --file verdict.json
```

1. Spawn `tripwire-skeptic` with up to four finding ids. It runs `board attack`.
2. Spawn a Defender: a fresh sub-agent of the finder's type. It runs `board defend`. Skip this for a finding with no attacks.
3. Spawn `tripwire-reviewer` as the judge. It runs `board judge`.

Each command takes inline JSON or `--file`. The shapes:

```json
{ "findingId": "F-004", "attacks": [
  { "level": "FATAL", "title": "The second discount may be a second code", "problem": "Step 3 does not say one code was used. Apply SAVE10 once and check the total." }
] }
```

```json
{ "findingId": "F-004", "none": "Walked the steps on a clean session; the evidence matches each step." }
```

```json
{ "findingId": "F-004", "answers": [
  { "n": 1, "decision": "rebut", "answer": "One code, pressed Apply twice, discount doubled.", "evidence": ["evidence/functional-2-double.png"] },
  { "n": 2, "decision": "concede", "answer": "Step 2 should name the product." }
] }
```

```json
{ "findingId": "F-004", "reproduced": true, "freshEvidence": ["evidence/reviewer-1-f004.png"],
  "scores": { "reproduced": 9, "evidence": 8, "impact": 6, "steps": 7 },
  "rulings": [{ "n": 1, "state": "rebutted" }],
  "reason": "Reproduced on a clean session; the new screenshot shows the doubled discount." }
```

`--as` must be a `skeptic-N` id to attack and a `reviewer-N` id to judge. A rebuttal with no evidence, or with a file that does not exist, is refused. The judge may also pass `"severity"` when the attacks showed it was wrong.

When you run `pnpm -s tripwire run finish`, Tripwire applies the same verdict rule as App mode. If a serious bug still owes its challenge, the answer includes a `next` line telling the Lead to run the round and finish again.

## Related

- [Tester cards](tester-cards.md) and the [user crowd](crowd.md)
- [Fix Guide arena](fix-guide-arena.md)
- [Architecture](architecture.md) for how the verdict is computed

# Crowd and challenge (design notes)

Status: built in 0.2.0. This is the note the work started from, kept for the record. The pages below describe what shipped. Where this note and the code differ, the code wins.

- [User crowd](../crowd.md)
- [Tester cards](../tester-cards.md)
- [Bug challenge round](../challenge.md)
- [Fix Guide arena](../fix-guide-arena.md)

## What changed from the design

- **Crowd size.** The note said 10 to 50 users. The code takes 2 to 50, with a default of 8 (5 in Claude Code mode).
- **Crowds on pull requests.** The note had the crowd run on base and head as part of a PR run. It is not part of `tripwire pr`. You run `tripwire crowd --base-url` yourself, or compare two crowd runs with `tripwire crowd compare`.
- **Stuck-point evidence.** Every stuck point has a screenshot. Crowd runs cut no clips.
- **The catalogue.** It ships 8 personas, 6 tours and 8 techniques. There is no screen-reader persona and no impatient shopper. Slow network is a persona, not a technique.
- **Where the card is recorded.** On the agent, not on every finding. The report counts findings by the tester that filed them first, and each bug file names the finder's card.
- **The Defender.** Not the finder itself. It is a fresh agent that works from the finder's playbook.
- **Challenge rules.** Besides the fatal rule (no fresh reproduction, no bug), a FATAL attack that was not beaten also sinks the bug, and the weighted total must reach 60 of 100. A finding takes at most 5 attacks, and one Skeptic takes up to four findings.
- **A bug that never got its challenge.** The note did not cover it. In the code it is not confirmed, and the run cannot come out Ready.
- **Pull request runs** skip the challenge round and keep their base-branch check.
- **Fix Guide arena.** Always three proposals, with three fixed approaches (smallest change, root cause, guard the edges) instead of dealt cards. Each proposal is attacked by one other proposer. There is no defend or revise step. At most 3 Critical bugs per run, and it needs a git repo to read.
- **Bookkeeping.** The cost estimate before a crowd was built. The `tripwire run next` driver was not. `tripwire run finish` does name the next step when a bug still owes its challenge.
- **From the MiroFish lessons, not built:** persona quotas, CPU throttling, a screen-reader input mode, patience in seconds, declared perturbations, start staggering, interviews and surveys, response caching for exact replay, and repeat runs per persona. Built: every persona field maps to a browser setting with a test, a closed action list with give up and done, budget ran out as its own outcome, counts in code, users' words labelled as opinion, seeds, and base against head with a small-sample warning.

The original note follows, unchanged.

Two ideas, one theme: **variety beats repetition, and a claim is only worth what it survives.**

## 1. User crowd
10 to 50 cheap persona agents use the real product through Tripwire's guarded browser, each chasing a real goal (sign up, book, pay, cancel). Code adds up the outcomes into numbers like "7 of 20 users gave up at payment, 6 of them on mobile". On a pull request the same seeded crowd runs on the base and head builds, so the report shows how the change moves those numbers.

Rules it keeps: tools test, models think (every stuck point has a screenshot, clip or trace); allowlist only; hard budget caps; local-first; MIT, written fresh.

## 2. Tester cards
A crowd of exploratory testers shares one scope, and each is dealt a different card, so twenty testers do not all try the same twenty things.

| Part of the card | Examples |
|---|---|
| Persona | impatient shopper, first-timer, power user, keyboard-only user, screen-reader user |
| Tour | money tour, back-alley tour, saboteur tour, interruption tour, landmark tour |
| Technique | boundaries, double submit, permission swap, slow network, back and refresh, stale tab |

- Dealt with no repeats and an even spread, from a seed, so a run can be repeated exactly.
- The card is recorded on every finding, so the report can say which approaches found bugs.
- Every tester gets the same scope text, word for word. Only the card differs.

## 3. Bug challenge round
Before a bug is confirmed, it has to survive an attack.

1. **Attack.** A skeptic agent reads the finding and its evidence and tries to knock it down: is this the expected behaviour? Is the evidence thin? Is it a duplicate? Is the severity inflated? Each attack is labelled FATAL, MAJOR or MINOR and must be specific and checkable.
2. **Defend.** The finder answers each attack: concede, or rebut with fresh tool evidence (a second reproduction, a clearer screenshot, the API response).
3. **Judge.** The Reviewer scores the finding on a written rubric (reproduced, evidence quality, impact, clarity of steps) without seeing which agent found it.

The fatal rule: a finding with no reproducible tool evidence cannot be confirmed, whatever the score. This sits on top of today's Reviewer, which already re-runs every bug.

## 4. Fix Guide arena (opt-in, Critical bugs only)
Three or four fix proposals, each written with a different card, attack each other. The one left standing becomes the Fix Guide, and the guide lists the attacks it survived. Off by default because it costs more.

## 5. Bookkeeping patterns worth taking
- A `tripwire run next` driver for Claude Code mode: one small command that reads the run folder and says the next step, so a long run survives a compacted conversation.
- One-line receipts from sub-agents. The work stays on disk; the Lead's context holds only receipts.
- The cost of a crowd (agents, model calls, waves) printed before anything is spent.

## Where the ideas came from
- **arena-skill** (github.com/Jakeschincariol/arena-skill, MIT): same task for every agent, a different strategy card each, attack, defend and revise, a blind judge with a weighted rubric and a fatal rule, and a small script that owns all the state. Ideas only; no code copied.
- **MiroFish** (github.com/666ghj/MiroFish, AGPL-3.0): crowd simulation with personas. Ideas only; no code taken.

## Lessons from studying MiroFish (AGPL-3.0, ideas only, no code taken)
MiroFish simulates thousands of agents on a pretend social network to predict opinion. Its useful patterns and its gaps:

1. **Personas in two layers, every field used.** A short story (2 or 3 sentences) plus a numeric behaviour config. MiroFish generates fields its runner never reads; ours each map to a Playwright setting or a decision rule, with a test proving it: device and viewport, network and CPU throttling, locale, input mode (touch, keyboard only, screen reader via the accessibility tree), patience in steps and seconds, reading depth. Drawn from a versioned catalogue with a seed and quotas (for example 40% mobile).
2. **Observe, then pick one action from a closed list.** Observation: a compact accessibility snapshot with element refs, the URL, the last action's result and the budget left. Actions include give_up(reason) and done(claim). Every action goes through the guard; irreversible controls are denied; test data only. Memory: a short rolling summary, plus the run's own step log (no knowledge graph; crowd users do not talk to each other).
3. **Scheduling and cost.** Seeded start staggering, separate caps for browser contexts and LLM calls, per-agent and per-run caps on steps, tokens and money, a cost estimate before the run, an output limit on every call, the kill switch. "Budget ran out" is its own outcome, never "gave up". MiroFish has none of this accounting.
4. **Perturbations declared up front, applied by the harness.** Slow 3G from step k, one allowlisted endpoint returning 500, an expired session. Logged as events and applied the same way on base and head. The model never invents them. (MiroFish's "inject variables mid-run" is not really implemented.)
5. **Code counts, the model narrates.** Funnels and outcomes are computed from the event log. The report writer gets that table and may only cite evidence ids; a validator rejects any stuck point whose id does not resolve to real evidence, and any number not in the table. PR runs show base vs head per persona with raw counts and a warning when the sample is too small. MiroFish's reports are narrative only, with no counts.
6. **Interviews as labelled opinion.** "Why did you stop?" answered from the stored step log, shown beside the evidence and labelled as model reasoning, never counted as evidence. A survey (one question across the crowd) is cheap and worth having.
7. **Reproducible.** Seeds for sampling, order and perturbations; temperature at or near 0; model id and prompt hash recorded; responses cached by prompt hash for exact replay; optional k repeats per persona to measure flakiness. Validated on the demo app: the crowd must find planted usability defects, and the PR comparison must flip when one is fixed. MiroFish has no seeds or validation.

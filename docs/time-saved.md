# Time saved, measured

Every report ends with a **Time saved** section. It answers one question for the person who would otherwise test by hand: how long would these same checks have taken me?

## What it shows

| Tile | Where the number comes from |
|---|---|
| Bugs found | Confirmed bugs on the board (all findings in the small print) |
| By hand | Each check the run did, times the minutes a manual tester needs for it |
| Tripwire took | The run's start to end time from `run.json` |
| Gemini cost | The Gemini share of the run's bill, from the cost tracker (every call's tokens at the price in `packages/core/src/llm/pricing.ts`) |

Under the tiles a table lists every kind of check, how many the run did, the minutes each, and the total.

## The written estimate

The minutes per check live in [`playbooks/hand-testing-times.md`](../playbooks/hand-testing-times.md), a plain table anyone can read: one page load is 1 minute, a filed bug report 15, a manual accessibility pass of one page state 20, a Sinhala or Tamil page check 20, and so on, each with the reason. They are Tripwire's own conservative estimates, not a study. Change them to match your team: copy the file to `playbooks/hand-testing-times.md` in your project and the next report uses your numbers.

## How checks are counted

- **App mode** keeps a step log (`steps.jsonl`), so every successful page load, click, screenshot, API call, scan and re-check is counted exactly. Failed tool calls are not counted.
- **Claude Code mode** has no step log, so the count comes from what the run left: screenshots, layout, accessibility and language files in `evidence/`, findings on the board, challenge-round lines and clips. Page visits and clicks are not counted, and the report says so, so the hand-testing time is an underestimate there.
- Both modes count findings filed (first posts, not updates), bug clips, the test plan and the report.

The numbers are also written to `time-saved.json` in the run folder, and `tripwire run` prints one line at the end: `time saved: about 14 h 6 min of hand testing done in 7 min (114.5x faster), Gemini cost $0.41`.

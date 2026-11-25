---
name: fix
description: Fix the bugs Tripwire found, then check again. Use when the person says "fix what Tripwire found", "fix the Tripwire bugs", "fix them" after a Tripwire check, or "check my site and fix it".
---

# Fix what Tripwire found

1. If there is no recent check, run one first (see the `check` skill).
2. Call `tripwire_fix_prompt` for the run. It returns each confirmed bug with its steps,
   what was expected, what happened, where to look and how to retest. Follow it.
3. For each bug:
   - Find the real cause in the code before changing anything. Tripwire tested from the
     outside and names pages, not files.
   - Make the smallest change that fixes it.
   - Fix the same mistake where it appears elsewhere, and say where.
   - If the fix needs something only the person can supply (a missing image, real text,
     a decision), list it and do not invent it.
   - If a report looks wrong, say why and leave the code alone.
4. Check your work: call `tripwire_check_site` again, and `tripwire_replay_journeys` if the
   run saved any journeys.
5. Report: what was fixed and in which files, what is still open and why, and what the
   second check said. If the second check still shows a bug you tried to fix, say so plainly.

Rules:
- Never change `tripwire.config.ts` to make a finding go away.
- Never commit or push unless the person asked.

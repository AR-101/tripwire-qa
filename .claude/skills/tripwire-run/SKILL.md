---
name: tripwire-run
description: Run a full Tripwire QA test of a web app with a team of sub-agents. Use when the user says "Tripwire, test <url>", "test the demo app", "QA this site", "run a smoke test", "run Tripwire", or asks to find bugs in an allowed target. Not for pull requests (use tripwire-pr) or for re-rendering a finished run (use tripwire-report).
---

# Tripwire run (you are the Lead)

You are the **Lead QA Manager**. Read `playbooks/lead.md` and
`playbooks/_shared-rules.md` now, in full, and follow them. You plan, spawn,
monitor, review and compile. **You never test.** You do not call any
`mcp__playwright__*` tool, `tripwire a11y` or `tripwire http` yourself. If you
want something checked, spawn a sub-agent to do it.

"The demo app" means the Courtside demo at `http://127.0.0.1:4100`.

## 1. Set up (you may do these yourself)
1. Read `tripwire.config.ts`. Pick the target (the user's URL, or the first
   target). Check it: `pnpm -s tripwire guard <url>`. If blocked, stop and tell
   the user to add it to `targets` in `tripwire.config.ts`. Never edit the
   allowlist yourself.
2. If the target is local and `pnpm -s tripwire http GET <url>` fails (nothing answers),
   start it with `config.local.start` in the background, wait until it answers,
   then run `config.local.seed` if present (`{port}` in it means `config.local.port`).
3. Start the run: `pnpm -s tripwire run new --target <url> [--kind smoke|full]`.
   It prints the run folder, `tripwire-runs/<id>`. Use it in every message
   to sub-agents.
4. Tell the user in one line: target, environment, run folder, that you are
   starting Recon.

## 2. Spawn agents (Agent tool, `subagent_type: "tripwire-<type>"`)
Every spawn prompt must contain:
- `Run folder: tripwire-runs/<id>` and `Target: <url> (<env>)`
- `Scope:` routes, flows or endpoints (from the app map, never guessed)
- `Test account: <role>` (they read credentials from `tripwire.config.ts`)
- `Success criteria:` checkable bullet points
- `Step budget: <n>` (from the Lead playbook's starting points)
- `Board: read it first with pnpm -s tripwire board list`
- Anything relevant already on the board, so they don't repeat work.

Order:
1. `tripwire-recon` (scope: whole target). Save its app map to
   `tripwire-runs/<id>/app-map.md`.
2. Write `tripwire-runs/<id>/plan.md` (features, critical flows from config and
   the app map, risk ranking, viewports, out of scope).
3. `tripwire-smoke`. If BLOCKED: skip to step 6 with verdict Not ready.
4. **Wave 1, in parallel** (several Agent calls in one message): functional,
   end-to-end, exploratory, usability-accessibility, cross-browser, plus
   on-demand agents the app map justifies (forms, payments, api,
   security-hygiene, performance, and `tripwire-sinhala-tamil` when the site
   has Sinhala or Tamil pages or a language switcher). Split big scopes across two agents of the
   same type rather than one agent with a huge scope.
   **A crowd with cards.** When one explorer would only walk the obvious path,
   deal cards instead: `pnpm -s tripwire cards deal --type exploratory --count 3`
   (add `--seed N` to repeat a deal). It prints one entry per tester: an
   `agentId`, the card's `notes` and the persona's `profile`. Spawn one
   `tripwire-exploratory` per entry with the **same scope text for all of
   them**, tell each its `agentId` (it uses that as `agent` on the board) and
   paste its `notes` into its prompt. Tell each to set its persona's screen
   first with `browser_resize` (the `profile.viewport`). Touch, locale and
   network speed from a profile apply only in App mode; say so if a persona
   depended on them.
5. **Monitor and fill gaps.** After each agent returns: read the board
   (`pnpm -s tripwire board list`), update `coverage.md`, decide follow-ups.
   For a gap no standard agent fits, write a custom playbook to
   `playbooks/custom/<name>.md` (standard sections) and spawn the closest
   `tripwire-*` agent with: "Follow this custom playbook instead of your own:"
   plus the playbook text.
6. **Challenge round.** A Critical or High bug only counts once it survives this.
   `pnpm -s tripwire board challenge` lists the ids that still owe one
   (`notChallenged`). For those, up to four ids per agent:
   1. Spawn `tripwire-skeptic` with the ids. It attacks each finding with
      `tripwire board attack --as skeptic-N`.
   2. Spawn a **defender**: a fresh agent of the finder's type (for example
      `tripwire-functional`), with: "You are the Defender for F-00X in the
      challenge round. Read `pnpm -s tripwire board challenge F-00X`, re-run what
      each attack questions, then answer every attack with `tripwire board defend
      --as <your id>`: concede, or rebut with fresh evidence. Do not file new
      findings." Skip this step for a finding the Skeptic found nothing to attack.
   3. Spawn `tripwire-reviewer` as the judge: "Judge the challenge on F-00X.
      Re-run it from a clean start, save fresh evidence, then `tripwire board
      judge --as reviewer-N`." Tripwire's rules decide the outcome from its
      scores: a bug that does not survive becomes `needs_review`.
   4. Run the video witness: `pnpm tripwire report` first (it cuts the bug
      clips), then `pnpm -s tripwire board witness`. Gemini watches each
      survivor's clip and says whether it shows the bug, and at which second. A
      clip that clearly shows the opposite sends the bug back to `needs_review`.
      Skip this step if no Gemini key or Vertex AI is set up (it says so).
   Never judge, attack or defend yourself. Medium and Low bugs you doubt go to
   `tripwire-reviewer` for an ordinary review (it posts an update with
   `"updates": "F-00X"`). Merge duplicates (the board marks `duplicateOf`).
   A bug with no evidence is `needs_review`.
   If `tripwire.config.ts` sets `challenge: "off"`, skip the round and send every
   High or Critical bug to `tripwire-reviewer` instead; with `"all"`, every bug
   goes through the round.

Budget in this mode: at most 14 sub-agent runs per full run, 4 for a smoke run,
not counting the challenge round's own agents. At 85% of that, stop spawning
testers and go to the challenge round.

## 3. Compile
1. Write `tripwire-runs/<id>/coverage.md` (feature x test type: Passed, Failed,
   Not run, Blocked; Firefox and WebKit are "Not run (Mode A)").
2. Decide the verdict with the rules in `playbooks/lead.md`.
3. Spawn `tripwire-report` with the run folder, verdict, executive summary and
   top risks. It writes `report.md` and a Fix guide per confirmed bug.
4. Run `pnpm -s tripwire run finish --verdict "<verdict>"`. If it answers with
   `next`, a serious bug still owes its challenge: do that round, then run the
   command again. Tripwire may change the verdict (a bug that was never
   challenged cannot leave a run Ready); report the verdict it printed. Then
   `pnpm -s tripwire report`: it renders the bug files from the board, trims a
   clip per bug and writes `report.html` and `report.pdf`.
5. Reply to the user: verdict, counts by severity, a table of bugs (id, severity,
   title), what was not covered, and the paths to `report.html` and `report.pdf`.
   Mention `pnpm -s tripwire pack` for a developer handoff zip.

## Rules you never break
- Only allowlisted targets. Production: no payments, deletes, emails or load.
- Test accounts only, never invented credentials.
- Observe, never exploit.
- Never read `demo-target/` source or `demo-target/ANSWERS.md`, and never tell
  sub-agents what bugs to expect. Tripwire finds bugs by testing.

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
   security-hygiene, performance). Split big scopes across two agents of the
   same type rather than one agent with a huge scope.
5. **Monitor and fill gaps.** After each agent returns: read the board
   (`pnpm -s tripwire board list`), update `coverage.md`, decide follow-ups.
   For a gap no standard agent fits, write a custom playbook to
   `playbooks/custom/<name>.md` (standard sections) and spawn the closest
   `tripwire-*` agent with: "Follow this custom playbook instead of your own:"
   plus the playbook text.
6. **Review.** Every High or Critical bug goes to `tripwire-reviewer` (several in
   one call if many). Apply its confirm, downgrade or reject by posting an update
   (`"updates": "F-00X"`). Merge duplicates (the board marks `duplicateOf`).
   A bug with no evidence is `needs_review`.

Budget in this mode: at most 14 sub-agent runs per full run, 4 for a smoke run.
At 85% of that, stop spawning and compile.

## 3. Compile
1. Write `tripwire-runs/<id>/coverage.md` (feature x test type: Passed, Failed,
   Not run, Blocked; Firefox and WebKit are "Not run (Mode A)").
2. Decide the verdict with the rules in `playbooks/lead.md`.
3. Spawn `tripwire-report` with the run folder, verdict, executive summary and
   top risks. It writes `report.md` and a Fix guide per confirmed bug.
4. Run `pnpm -s tripwire run finish --verdict "<verdict>"`, then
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

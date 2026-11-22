# Claude Code mode

In Claude Code mode your Claude Code session is the Lead. It plans the run, starts Tripwire's sub-agents, reads the findings board and compiles the report. It needs no API key and no `.env`: the work runs on your own Claude plan. Everything it needs ships in the repo: skills, sub-agents, two MCP servers and a guard hook.

## Start a run

1. Run `pnpm bootstrap` once (see [Getting started](getting-started.md)).
2. Start the demo app with `pnpm demo`, or have your own target running.
3. Open the repo folder in Claude Code. Trust the folder if it asks; the project settings turn on the MCP servers and the guard hook.
4. Say what you want tested:

```text
Tripwire, test the demo app
Tripwire, run a smoke test on http://127.0.0.1:4100
Tripwire, test PR 42
Tripwire, rebuild the report for the last run
```

The URL must be a target in `tripwire.config.ts`. The Lead never edits the allowlist for you. If a URL is blocked, add it yourself.

## How the session becomes the Lead

`CLAUDE.md` at the repo root tells the session which skill to use. The skill tells it to read `playbooks/lead.md` and `playbooks/_shared-rules.md` and to follow them. From there the Lead:

1. Checks the target with `pnpm -s tripwire guard <url>` and starts a run folder.
2. Sends Recon to map the app, then writes `plan.md`.
3. Runs Smoke as a gate. If Smoke is blocked, the run stops with Not ready.
4. Starts wave one in parallel: functional, end-to-end, exploratory, usability and accessibility, cross-browser, plus extras the app map justifies.
5. Reads the board after each agent returns, updates `coverage.md` and fills gaps.
6. Sends every High or Critical bug to the Reviewer.
7. Starts the Report agent, finishes the run and builds `report.html` and `report.pdf`.

The Lead never tests. It does not call a browser tool itself.

## The skills

They live in `.claude/skills/`.

| Skill | Use it for | Example |
|---|---|---|
| `tripwire-run` | A full or smoke test of an allowed target | "Tripwire, test the demo app" |
| `tripwire-pr` | A branch or pull request, with a PASS, WARN, FAIL or INCOMPLETE verdict | "Tripwire, test PR 42" |
| `tripwire-report` | Rebuilding the report or the handoff pack for a finished run | "make the report" |

PR runs have their own page: [PR testing](pr-testing.md).

## The sub-agents

`.claude/agents/` holds one file per agent type, named `tripwire-<type>.md`: recon, change-impact, smoke, functional, regression, end-to-end, exploratory, usability-accessibility, cross-browser, api, performance, payments, forms, security-hygiene, reviewer and report.

These files are generated from `playbooks/`. Do not edit them by hand. Edit the playbook, then run `pnpm sync-agents`. See [Playbooks](playbooks.md).

Agents on the strong tier (recon, change-impact, exploratory, reviewer) use your session's model. The rest use Haiku.

## The MCP servers

`.mcp.json` starts two servers from `node_modules`, so nothing is downloaded when Claude Code opens the folder.

| Server | Started by | What it is |
|---|---|---|
| `playwright` | `scripts/mcp/playwright.mjs` | The browser the sub-agents drive. Headless Chromium, video recording on, only the origins in `targets` can load. |
| `tripwire-rea` | `scripts/mcp/rea.mjs` | REA, a reverse engineering toolkit the Recon agent uses to read the page it has open. |

The browser server sends all traffic through Tripwire's network guard, so workers and WebSockets are held to the allowlist too. Its files land in `tripwire-runs/.mcp-output/` until `tripwire collect` moves them into the run.

Two switches, both environment variables set before you start Claude Code:

- `TRIPWIRE_HEADED=1` shows the browser window.
- `TRIPWIRE_CHROMIUM_PATH=/path/to/chrome` uses a Chromium you choose.

The browser server reads `targets` when it starts. After you change the allowlist, restart Claude Code.

## The guard hook

`.claude/settings.json` registers a `PreToolUse` hook, `scripts/guard-hook.mjs`. It runs `tripwire guard` before browser navigation, `Bash`, `WebFetch`, `Read`, `Grep`, `Glob` and sub-agent starts. It blocks:

- Browser navigation to a URL that is not a target.
- Shell HTTP calls (`curl`, `wget`, `Invoke-WebRequest` and friends) to a URL that is not a target.
- `WebFetch` to a URL that is not a target.
- Reading or searching `demo-target/` and the demo's answer key. Agents test the demo through its UI and API only.
- In a PR run, starting a `tripwire-*` agent that is not in the change plan.

The hook fails closed. If it cannot run (no `node_modules`, a broken config), the tool call is blocked with exit code 2 and a message that says how to fix it.

The same settings file also denies reading `.env` and allows `pnpm tripwire` commands and the two MCP servers without a prompt.

Working on the demo app itself? Start Claude Code with `TRIPWIRE_DEV=1` and the guard lets you read `demo-target/`.

## The commands the skills use

You rarely type these. They are how the Lead and its sub-agents keep the run folder honest.

```bash
pnpm -s tripwire run new --target http://127.0.0.1:4100 --kind smoke
pnpm -s tripwire run current
pnpm -s tripwire run agent smoke-1 --type smoke --status PASS --summary "Main journey works"
pnpm -s tripwire run finish --verdict "Ready with risks"
```

| Command | What it does |
|---|---|
| `run new [--kind full\|smoke\|regression\|pr] [--target URL]` | Makes `tripwire-runs/<id>/`, marks it active and prints the folder. Refuses a target that is off the allowlist. |
| `run current` | Prints the active run folder. |
| `run agent ID --type T --status PASS\|FAIL\|BLOCKED\|PARTIAL [--summary S]` | Records a sub-agent's result in `agents/ID.json`, so reports and PR comments say what ran. |
| `run finish [--verdict V]` | Marks the active run finished and stores the verdict. |
| `board post '<json>'` or `board post --file f.json` | Posts or updates a finding. A bug with no evidence is stored as `needs_review`. |
| `board list [--type bug\|observation\|needs_review]` | The board's latest state. |
| `collect` | Moves screenshots and videos the browser server saved into the run's `evidence/` folder. |
| `guard [URL]` | Exit 0 if the URL is allowed, 2 if it is blocked. |
| `a11y`, `layout`, `http`, `crawl`, `lighthouse`, `net` | Test tools. Every one checks the allowlist first. |
| `report`, `pack` | Build the report, or the developer handoff zip. |

## Watch a run in the dashboard

Yes, you can. The dashboard reads run folders, whoever drives them. Start it with `pnpm dashboard`, open http://127.0.0.1:4700, go to Runs and open the run.

What you get for a Claude Code run:

- The findings board updates live as agents post.
- The report, the bug pages, PDF download, handoff pack and ticket filing all work once the run is finished.

What you do not get: the per-step activity feed, live cost and the Stop button. Those come from `events.jsonl`, which only App mode writes. To stop a Claude Code run, tell the Lead to stop.

## Limits

- Chromium only. Firefox and WebKit are recorded as "Not run (Mode A)" in coverage. Use [App mode](app-mode.md) for cross-engine runs.
- No dollar budget. The skill caps the run at 14 sub-agent runs for a full run and 4 for a smoke run instead.
- Sub-agents read test accounts from `testAccounts` in `tripwire.config.ts`. The password vault that hides passwords from models is an App mode feature. Use throwaway test accounts.
- The Lead follows its verdict rules from the playbook. PR verdicts are still computed in code by `tripwire pr finish`.
- A wildcard preview target (`https://*-myteam.vercel.app`) is matched by the hook, but the browser server only loads exact origins. For a PR preview in this mode, list the exact preview URL as a target.

# Architecture

Tripwire is a pnpm monorepo. One engine package holds the safety layer, the tools, the agent runner and the report builder. A CLI, a dashboard and a set of Claude Code files sit on top of it. Both modes write the same run folder, so a run looks the same whoever drove it. This page maps the packages, the run folder, the findings board, how agents run and how the verdict is computed. `SPEC.md` is the design. Where it and the code differ, the code wins.

## The big picture

```mermaid
flowchart LR
  You([You]) --> Lead
  Lead -- "plan, spawn, wait" --> Recon
  Lead --> Testers["Testers (smoke, functional, exploratory, ...)"]
  Recon -- "app map" --> Lead
  Testers -- "findings + evidence" --> Board[(Findings board)]
  Board --> Reviewer
  Reviewer -- "confirm, downgrade, reject" --> Board
  Board --> Lead
  Lead -- "verdict (checked in code)" --> Report["Report agent"]
  Report --> Out["report.html, report.pdf, bugs/"]
  Testers -. "real browser, allowlist only" .-> Target[(Your app)]
  Reviewer -.-> Target
```

Since 0.2.0 one more step sits between the board and the verdict: the [challenge round](challenge.md). A Skeptic attacks each serious bug, a Defender answers, the Reviewer re-runs it and judges, and code decides whether it counts. A [user crowd](crowd.md) is a different kind of run with no Lead at all.

Three rules shape everything:

- The Lead never tests. In App mode it has no browser tool at all.
- Agents talk to each other only through the findings board and requests to the Lead.
- Safety is code. Every tool call passes the allowlist, the environment rules and the rate limit.

## The packages

| Package | What it does |
|---|---|
| `packages/core` (`@tripwire/core`) | The engine: config and allowlist, safety layer, LLM providers, agent runner, team, tools, findings board, report and PDF, bug clips, handoff pack, PR flow, tickets, MCP client. |
| `packages/cli` (`@tripwire/cli`) | The `tripwire` command. Strict option parsing, help, `doctor`, App mode runs, PR runs, and the run-folder and tool commands Claude Code mode uses. |
| `packages/web` (`@tripwire/web`) | The dashboard: a Node server on 127.0.0.1 with the API (`engine/`) and a Next.js UI (`app/`, `components/`). It drives App mode runs in the same process. SQLite through Prisma for projects and settings. |
| `packages/github` (`@tripwire/github`) | A small GitHub client: read a PR, find a preview deployment, upsert the PR comment, start and complete the check run. Ships a stand-in API for the PR lab. |
| `packages/jira` (`@tripwire/jira`) | A small Jira Cloud client: issues, labels, attachments, priorities. Ships a stand-in Jira for the Jira lab. |
| `packages/site` | Placeholder for the marketing site. |

Outside `packages/`:

| Path | What it is |
|---|---|
| `playbooks/` | What each agent knows. Source of truth for both modes. |
| `.claude/skills/`, `.claude/agents/`, `.claude/settings.json`, `.mcp.json` | Claude Code mode: skills, generated sub-agents, the guard hook, the MCP servers. |
| `scripts/` | `bootstrap.mjs`, `sync-agents.mjs`, `check-playbooks.mjs`, `guard-hook.mjs`, the MCP launchers in `scripts/mcp/`, and the labs. |
| `demo-target/` | The demo booking app. Agents test it through its UI and API only. |
| `action.yml`, `examples/github/tripwire.yml` | The GitHub Action and an example workflow. |
| `tripwire.config.ts`, `.env.example` | Project config and the environment template. |

### Inside `packages/core/src`

| File or folder | Job |
|---|---|
| `config.ts` | Load `tripwire.config.ts`, find the project root, answer "is this URL allowed?" |
| `safety.ts` | `Guard` (allowlist and production rules), `RateLimiter`, `KillSwitch`, `Vault` |
| `llm/` | One adapter per provider, the model router with fallback, the price table, the preflight check |
| `runner.ts` | Run one agent: the model, tools, model loop |
| `team.ts` | The App mode team: agent catalogue, model plan, the Lead's tools, queue, verdict check, compile |
| `tools/` | The tools registry, browser session and tools, egress proxy, layout check, HTTP and crawl, board tools, REA |
| `board.ts`, `board-merge.ts` | Run folders and the findings board |
| `arena/` | Seeded dealing of tester cards, the rubrics and their rules, card statistics, the cost estimate |
| `challenge.ts` | The bug challenge round: attacks, answers, rulings, and the verdict rule for bugs that were never challenged |
| `crowd.ts` | The user crowd: goals and milestones, outcomes, the funnel, base against head |
| `fix-arena.ts` | The Fix Guide arena for Critical bugs |
| `report.ts`, `reporting.ts`, `bugfile.ts`, `clips.ts`, `pdf.ts`, `pack.ts` | Reports, bug files, clips, PDF, handoff zip |
| `pr/` | Read-only git, change classification and planning, builds, PR comment, the PR flow |
| `tickets/`, `mcp/` | The push engine, Jira and MCP sinks, the ledger, the MCP client |

## The run folder

Every run lives in `tripwire-runs/<id>/`. The id is the start time, like `2026-11-22T10-15-30`.

```text
tripwire-runs/
  CURRENT                 the id of the active run
  tickets.json            the ticket ledger, shared by every run
  cases/                  saved regression cases, one JSON file each
  <id>/
    run.json              project, mode, kind, target, status, verdict, cost, models
    board.jsonl           the findings board (append-only)
    challenges.jsonl      the challenge round: every attack, answer and ruling (append-only)
    events.jsonl          the event stream (App mode)
    steps.jsonl           every tool call with its input, output and timing (App mode)
    plan.md, plan.json    the Lead's test plan
    app-map.json          Recon's map of the app (app-map.md in Claude Code mode)
    coverage.md           feature by test type: Passed, Failed, Not run, Blocked
    agents/<agent>.json   each agent's result
    bugs/F-003.md         one file per confirmed bug, with a fix guide
    evidence/             screenshots, videos/, clips/, traces, saved HTTP and scan output
    report.md             the Report agent's write-up
    report.html           the full report
    report.pdf            the same, for sending
    crowd.json            crowd runs only: every user, the counts, the funnel, where users stopped
    fix-arena.json        runs with a Fix Guide arena: proposals, attacks, totals, the winner
    change-impact.json, change-impact.md, pr-builds.json, pr-comment.md, pr-result.json   PR runs only
```

Both modes use this layout. That is why `tripwire report`, `tripwire pack`, ticket pushes and the dashboard work on any run.

## The findings board and the events files

### `board.jsonl`

One JSON line per post. A line is either a new finding or an update to an earlier one (`"updates": "F-004"`). The latest state of each finding is folded from those lines by `board-merge.ts`, a pure function the engine and the dashboard share, so both always agree.

A finding has a type: `bug`, `observation` or `needs_review`. The board enforces a few rules when a finding is posted:

- **Evidence gate.** A bug with no evidence is stored as `needs_review`.
- **Required fields.** A bug needs severity, priority, steps to reproduce, expected and actual.
- **Evidence must exist.** Every evidence path has to be a real file in the run.
- **Dedupe.** A hash of page, element and title marks a second filing of the same thing as `duplicateOf` the first.
- **Authority.** Only the Lead and Reviewers can review a finding or set `onBase`. Their decision overrides testers.

Ids are `F-001`, `F-002` and so on.

### `events.jsonl`

App mode appends one event per line: `run.started`, `agent.spawn`, `agent.status`, `llm` (tokens and cost), `tool`, `plan`, `agent.request`, `agent.define`, `agent.message`, `agent.stop`, `model.fallback`, `agent.done`, `compile`, `report.built`, `run.finished`. The 0.2.0 features add `challenge.started`, `challenge.finished`, `challenge.warning`, `crowd.dealt`, `crowd.started`, `crowd.user`, `fixarena.started` and `fixarena.done`.

The dashboard streams `events.jsonl`, `board.jsonl` and `run.json` to the browser as Server-Sent Events. Each message carries a byte cursor, so a reconnecting browser resumes where it left off. Replay reads the same files, which is why a replay matches the live view. Claude Code runs have no `events.jsonl`, so the dashboard shows their board and report but not step-by-step activity.

## How agents are run

### The runner

`runAgent` in `runner.ts` runs one agent. An agent is:

- a system prompt: `_shared-rules.md`, `bug-report-format.md`, its playbook, plus runtime notes (its id, the allowed targets, account roles, installed browser engines);
- a task from the Lead: scope and success criteria;
- a list of tools;
- an output schema and a step budget.

The loop is model, tools, model. It ends when the agent submits its result through `submit_result` (the Lead's version is `run.compile`), runs out of steps, the budget is used up, the Lead stops it or the kill switch fires. The output is validated against the schema. A bad shape goes back to the agent to fix.

### The tools registry

Tools are defined with a name, a description and a zod schema (`tools/registry.ts`). `executeTool` validates the input, fills test-account placeholders from the vault, runs the tool, scrubs secrets from the output, logs the step to `steps.jsonl` and returns text to the model.

| Group | Tools |
|---|---|
| Browser | `browser.open`, `goto`, `click`, `fill`, `select`, `hover`, `press`, `scroll`, `snapshot`, `screenshot`, `console`, `network`, `setNetwork`, plus `layout.check` and `a11y.scan` |
| Network | `api.request`, `crawl.sitemap`, `perf.lighthouse` |
| Board | `findings.post`, `findings.list`, `findings.review`, `evidence.attach`, `test.saveCase` |
| Challenge round | `findings.attack` (Skeptic), `findings.defend` (Defender), `findings.judge` (Reviewer), `findings.challenge` (read the exchange) |
| Crowd users only | `crowd.done`, `crowd.give_up` |
| REA (Recon only) | `rea.inspect_page`, `rea.analyze_bundle` |
| Lead only | `plan.write`, `agent.spawn`, `agent.spawnCrowd`, `agent.wait`, `agent.message`, `agent.stop`, `agent.define`, `board.read`, `coverage.update`, `budget.status` |

Each agent type gets a fixed subset, set in `AGENT_TYPES` in `team.ts`. Each agent also gets its own browser session, with video and a Playwright trace recorded, all traffic sent through the egress proxy.

### Tiers and the team

Each type has a tier, strong or cheap, which maps to a model through the model plan (`lead`, `strong`, `cheap`, `reviewer`, `fallback`). A `ModelRouter` wraps each model and switches to the fallback after repeated provider errors. See [App mode](app-mode.md).

`Team` runs the show: it starts the Lead, queues spawned agents (4 at once by default, 25 in total), tracks cost, refuses new agents at 85% of the budget, and compiles at the end. A PR run adds a Change Impact step before the Lead and a change plan that limits which types can start.

Three things in `Team` are new in 0.2.0:

- **The challenge round** (`challengeAll`). After the Lead finishes and before the verdict, every bug that owes a challenge gets one, in batches of four findings: a Skeptic, a Defender on the finder's playbook, then a Reviewer as judge. The Lead cannot spawn a Skeptic. See [Bug challenge round](challenge.md).
- **Tester cards** (`spawnCrowd`, the Lead's `agent.spawnCrowd` tool). Several testers share one scope and each is dealt a persona, a tour and a technique from a seed. The persona is set on the agent's browser session before it opens. See [Tester cards](tester-cards.md).
- **Crowd runs** (`startCrowd`). No Lead. Tripwire deals a persona to each simulated user, checks milestones against the page after every action and counts the outcomes in code. See [User crowd](crowd.md).

An opt-in fourth, the [Fix Guide arena](fix-guide-arena.md) (`fixArenas`), runs after the report is written.

In Claude Code mode there is no runner. The session is the Lead, the sub-agents in `.claude/agents/` are the team, the Playwright MCP server is the browser, and the `tripwire` CLI gives them the same board, guard and report builder.

## How the verdict is computed

The Lead proposes a verdict. Code has the last word (`checkVerdict` in `team.ts`, `prVerdict` in `pr/change.ts`).

For full and smoke runs, from the confirmed bugs on the board (duplicates excluded). With the challenge round on, a bug that needed a challenge and never got one is not confirmed:

| Board state | Result |
|---|---|
| A confirmed Critical bug | Not ready, whatever the Lead said |
| A confirmed High bug and the Lead said Ready | Ready with risks |
| The Lead did not finish | Incomplete (Not ready if a Critical is already confirmed) |
| A Critical or High bug was never challenged | Incomplete (Not ready if a Critical is already confirmed) |
| Otherwise | The Lead's verdict stands |

For PR runs only new bugs count. A bug the Reviewer reproduced on the base build is listed but ignored:

| Board state | Result |
|---|---|
| A new High or Critical bug | FAIL |
| The run did not finish | INCOMPLETE |
| Only new Medium or Low bugs | WARN |
| No new bugs | PASS |

Every change Tripwire makes to the Lead's verdict is written into the report as a note. After the verdict, the Report agent writes `report.md` and a fix guide per bug, then code renders the bug files, clips, `report.html` and `report.pdf` from the board itself. In Claude Code mode, PR verdicts go through the same `prVerdict` when `tripwire pr finish` runs. For other Claude Code runs the Lead applies the playbook's rules and records the verdict with `tripwire run finish`, which applies the never-challenged rule in code (`verdictAfterChallenge` in `challenge.ts`). Crowd runs have no verdict of this kind: their headline is a count, like "5 of 8 reached the goal".

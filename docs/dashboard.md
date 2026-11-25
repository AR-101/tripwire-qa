# Dashboard

The dashboard is Tripwire's local web app. You add projects, start App mode runs, watch the team work on the QA Floor, read reports and file tickets. It runs on your computer, listens on 127.0.0.1 only and keeps its data next to your code. This page walks through each screen.

## Start it

```bash
pnpm dashboard
```

Open http://127.0.0.1:4700. To use another port:

```bash
TRIPWIRE_PORT=4701 pnpm dashboard
```

Ctrl+C in that terminal stops the dashboard and any run it started, browsers included.

## It is local, and it checks

- The server binds to 127.0.0.1. Other machines on your network cannot reach it.
- It only answers requests addressed to `127.0.0.1`, `localhost` or `[::1]` on its port. That stops a web page in another tab from reaching it through a DNS trick.
- Anything that changes state must come from the dashboard's own pages and carry a JSON body. A cross-site form cannot do that.
- There is no login, because there is nothing to log in to: no account and no cloud copy.

Do not put it behind a public proxy. It is built for one person at one computer.

## The top bar

| Item | Where it goes |
|---|---|
| Projects | Every site your team tests |
| Runs | Every run on this computer |
| Settings | Keys, models, run defaults, connections, your data |
| More | Pull requests (branch and PR runs), Saved tests (instant checks that replay by code for free, and cases the team replays). A run's report page has Copy fix prompt, which puts the bugs on the clipboard as one message for your AI coding tool and Playbooks (what each agent knows) |
| New run | The form that starts a run |

While a run is going, a "Run in progress" chip takes you straight to it. The bar also holds the theme button (sun or moon).

Under the bar, a four-step strip shows where you are in a run: pick a project, set up the run, watch the team, read the proof. Finished steps turn green and are links back.

New here? The Projects page opens with a getting started guide. It ticks itself off as you add a project, connect a model, start a run and open a report. Bring it back any time with **How it works**.

## Projects

A project is a site plus the rules for testing it. The project from `tripwire.config.ts` shows up on its own. It is read from that file, so you edit the file, not the form.

Add more projects with the form: name, environment, targets (the allowlist), test accounts, critical flows, requirements, a repository folder, a default budget and a rate limit. Test-account passwords are encrypted on your computer and never shown again. Before saving you confirm two things: that you read the data notice, and that you own the product or have permission to test it.

A project page shows its runs, the last verdict, bugs in the last run and what it has cost so far.

## New run

Three things: pick a project, pick **Quick check** (a smoke run) or **Full test**, press **Start**. Everything else uses your usual choices from Settings.

**Other kinds of run** opens the special ones: replay saved regression cases, test a branch or pull request (a base and a head branch), or a **User crowd**. A crowd is not a bug hunt: you set Users (2 to 50), a Goal and a Seed, and simulated users with different personas try that one goal. See [User crowd](crowd.md).

**Change** opens the options for this run only:

- **Browsers**: Chromium, Firefox, WebKit. Missing engines come with the command that installs them.
- **Models**: the defaults, your own picks, or Free mode, which runs every agent on Ollama.
- **Budget cap**, **Agents at once** and **Most agents in the run**.
- **Challenge round** (full, smoke and regression runs): which bugs must survive a Skeptic before they count. See [Bug challenge round](challenge.md).
- **Notes for the Lead**: anything the team should know.

A production target shows a reminder that the team stays read-only there.

One run at a time. If one is already going, stop it or let it finish first.

## Watching a run

Opening a run shows the office: a drawn floor where each agent has a desk and you can watch it think, click, type and file. One line above it says what is happening, with the five stages (Plan, Map, Test, Review, Report) and three figures: bugs, spend and time. The findings board sits beside it.

**See all agents and the details** opens a card per agent (a wave in its colour rises as it uses its steps and fills the card when it finishes) and the Overview, Team, Coverage and Cost tabs.

| Room | Who works there |
|---|---|
| Command | The Lead |
| Recon | The Recon agent, mapping the app |
| Testing bay | The testers, and the users of a crowd run |
| Findings board | Everything the agents pinned: bugs, things to review, observations |
| Review & report | Reviewers, the Skeptic and the Report agent |

Click an agent to see what it is doing, its model, its steps and its summary. Click a pin on the board to open that finding. The header shows elapsed time, tokens, cost against the budget, how many agents are busy and the bug count.

Under the floor are four tabs: Overview, Team, Coverage and Cost. A crowd run adds a fifth, **Crowd**: how many users reached the goal, the funnel, where users stopped, and each user with its persona, outcome and own words (opinion, not evidence). Beside it are three more: Board, Activity (filter by All, Findings, Screens or Lead) and Ask the Reporter, where you type a question about the run. Asking uses the run's cheap model, so it costs a little.

### Replay

Open a finished run and the floor replays it. The replay bar has play and pause (space works too), a position slider, speed control and markers for key moments you can jump to. A replay shows exactly what the live view showed.

### Stop

The Stop button sits in the run header. Press it, then press again to confirm. Every agent and browser shuts down, and the run keeps what it found: bug files and `report.html` are written straight away.

Stop only appears for runs this dashboard started. A run from the CLI stops with Ctrl+C. A Claude Code run stops when you tell the Lead to stop.

### Runs from the CLI and Claude Code

The Runs list shows every run folder, whoever made it. CLI runs look the same as dashboard runs. Claude Code runs show their findings board, report and bug pages, but no step-by-step activity or live cost.

## Reports

A finished run has a Report page: the verdict, confirmed bugs, spend, duration and coverage, then bugs by severity, where it broke by page, a searchable list of findings and the Report agent's write-up.

From there you can:

- **Download PDF**.
- **Handoff pack**: one zip for a developer, with the report, bug files, clips, videos and evidence. Playwright traces are optional. They record the test-account logins typed during the run, so leave them out when the pack leaves the team.
- **File tickets** (next section).

Each finding opens a bug page: environment, steps to reproduce, expected and actual, screenshots, the clip, the full session video, traces and a fix guide. When the bug went through the challenge round, a **Challenge round** panel shows the score, whether it survived, and every attack with its level, its answer and the evidence behind the answer. A serious bug that never got its round is marked "Not challenged yet" and is not counted. **Mark not a bug** moves it off the bug list. Add a reason and the team reads it before the next run, so it does not file the same thing again.

## Tickets

**File tickets** on the report sends every confirmed bug to Jira or to an MCP tracker you connected. A bug is never filed twice: push again and bugs that already have a ticket are found and linked. Jira gets screenshots and the clip attached. MCP trackers get the evidence listed by path. Ticket keys then show next to each finding.

Set the trackers up under Settings, Connections, or in `tripwire.config.ts`. Details in [Integrations](integrations.md).

## Pull requests, Regression, Playbooks

- **Pull requests** lists branch and PR runs with their verdict, new bugs, files changed and risk. Each has the PR comment ready to copy. The page also shows the example GitHub workflow. See [PR testing](pr-testing.md).
- **Regression** is the library of journeys agents saved after a flow passed. Pick cases, set a budget and re-run them. No exploring, so it stays cheap.
- **Playbooks** lists every playbook with a pass or fail from the playbook checks. Open one to edit it. Every save is checked. See [Playbooks](playbooks.md).

## Settings

| Section | What you set |
|---|---|
| API keys | One key per provider. Saved keys are encrypted and win over `.env`. Remove one and `.env` is used again. |
| Local models | The Ollama URL, and which models it has pulled. |
| Default models | `lead`, `strong`, `cheap`, `reviewer` and `fallback` for runs started here. |
| Run defaults | Budget, agents at once, team size cap, rate limit, browsers and the challenge round. |
| Connections | Jira, MCP servers, and whether a GitHub token is present. |
| Your data | The folders where runs, settings and playbooks live. |

Settings apply to runs started from the dashboard. The CLI reads `.env` and `tripwire.config.ts`.

## Light and dark

The dashboard opens in the dark theme. Press the sun or moon button in the top bar to change it. Your choice is remembered in the browser.

## Where the dashboard keeps things

| What | Where |
|---|---|
| Runs, evidence and reports | `tripwire-runs/` |
| Projects, settings and saved keys (SQLite) | `.tripwire/tripwire.db` |
| The key that encrypts saved secrets | `.tripwire/secret.key` |
| Playbooks | `playbooks/` |

Delete a folder and it is gone. There is no other copy. More in [Safety and privacy](safety-and-privacy.md).

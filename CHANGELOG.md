# Changelog

All notable changes to Tripwire QA are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

**CodeGraph as an optional code map**
- When a project has a [CodeGraph](https://github.com/colbymchenry/codegraph) map (made with
  `codegraph init`), a pull request run follows the changed code back to the pages and
  endpoints that use it. Change Impact is told, and code adds any page the plan left out:
  pages to Functional, endpoints to API. The fallback plan gets them too.
- With the folder checked out at the head of the change, only the symbols on the changed
  lines start the search, so a small edit in a big file does not pull in every page.
- `change-impact.md` and `tripwire pr prepare` show the pages, the file that serves each and
  the chain of callers.
- The fix prompt lists the file and line that serve each bug's page, and the code the page
  hands the request to.
- Tripwire reads the map read-only through Node's built-in SQLite, so no package is added. It
  never downloads CodeGraph or makes a map, and runs `codegraph sync` with usage reporting,
  update checks, the watcher and prompt hooks switched off.
- `tripwire engines` lists CodeGraph and the project's map, and `tripwire engines updates`
  watches its releases.
- Checked on a real CodeGraph 1.6.2 map of the dashboard. Pages are end points (a page that
  links to a changed page is not changed), a page route is tied to its own file when CodeGraph
  mixes up the many Next.js handlers called `Page`, and an exact page address beats a pattern.
  Its npm launcher is also told never to download a missing part on its own.

## [0.3.0] - 2026-11-26

### Added

**Connector, quick check and fix prompt**
- `tripwire check [URL]`: a quick check by code alone, with no AI model. It finds pages that
  do not load, links that lead nowhere (also on servers that answer every unknown address with
  the home page), images that do not show, serious accessibility problems and controls that
  cannot be reached on a phone. Findings go on the board with evidence.
- `tripwire fix-prompt [runId] [--copy]` and a Copy fix prompt button on the report page: the
  confirmed bugs as one message for any AI coding tool.
- `tripwire connect`: onboarding in three steps. It tests the connection, adds Tripwire to
  Claude Code's or Cursor's settings without touching other servers, and says what to ask
  your tool to see it worked. The dashboard has the same steps under Settings, Connections.
- `tripwire mcp serve`: Tripwire as an MCP connector for Claude Code, Cursor and other tools
  that speak MCP, with ten tools. `tripwire mcp config` prints the settings to paste.
- Tripwire as a Claude Code plugin (`plugin/`, listed by `.claude-plugin/marketplace.json`):
  it shows in the plugin list with an on and off switch. The first start installs Tripwire
  into the plugin's data folder while answering "still setting up", then hands over to the
  real connector with no restart. Comes with the skills `/tripwire:check`, `/tripwire:fix` and `/tripwire:security`.
- `tripwire_setup`: the connector now starts in a project that has no `tripwire.config.ts`,
  says so, and can write the starter config for an address on this computer. It never
  changes an existing config and refuses addresses on the internet.

**Security check of the project folder**
- `tripwire security [folder]`: checks the files AI coding tools read (CLAUDE.md, AGENTS.md,
  `.mcp.json`, Cursor, Windsurf, Copilot, Gemini and Codex settings, hooks, skills) for hidden
  text, launchers that download whatever is newest, keys written into settings, permissions
  that let a tool run anything, hooks that run network commands, and plain http servers. By
  code alone, nothing leaves the computer.
- 0security as an optional second engine, found when installed and never downloaded by
  Tripwire. It checks model files that run code when loaded and, with `--deps`, known
  advisories in dependencies (this sends package names to the public OSV database). It runs
  with no keys, no usage reporting and no update check.
- SARIF in and out: `--sarif FILE` writes the findings for GitHub code scanning, and
  `--import FILE` brings another scanner's SARIF onto the board as a run.
- `tripwire_check_security` in the connector and the `/tripwire:security` skill in the plugin.
- `tripwire engines` lists 0security, and `tripwire engines updates` watches its releases.

**Testing engines**
- A second engine. Selenium WebDriver replays key results in a separate browser driver:
  Critical and High bugs before the Reviewer confirms them, and one critical flow that passed
  before Smoke, Regression or End to end call it passed. A result only one engine sees goes
  to `needs_review`. Same allowlist and network guard as the main browser, never on production.
- An engine picker in code: it reads the project's files and what is installed and says which
  engine does which job, with the reason. `tripwire engines` shows it.
- REST Assured handover: for Java projects the API and Reviewer agents write the API checks
  they ran as runnable REST Assured tests, in a small Maven project in the run folder.
- REST Assured as a second opinion on API results: when a Java kit and Maven are on the
  computer, exported checks are run once and compared with what Tripwire's client saw. A
  result the two disagree on goes to `needs_review`. Never on production, target only,
  redirects not followed, and no keys or shell variables reach the Java process.
- `tripwire engines test [runId] --env NAME` runs a run's exported tests yourself.
  `tripwire engines` now runs one sample Java test to prove REST Assured works.
- Java and Maven are found without changing the PATH: `TRIPWIRE_JAVA_HOME`,
  `TRIPWIRE_MAVEN_HOME`, the usual install folders and `~/.tripwire/tools`.
- Vitest handover: projects that are not Java get their API checks as Vitest tests in a small
  npm project in the run folder, and Tripwire runs them once with its own pinned Vitest and
  compares the result. `format` on the export picks Vitest or REST Assured by hand.
- `tripwire engines updates` asks npm and Maven Central for newer releases of every pinned
  engine and says up to date, wait (younger than 14 days) or update. It changes nothing.
- A Dependabot config opens weekly update pull requests with the same 14-day wait.
- Saved journeys: a named journey both browser engines agree on is saved as data and as a
  Playwright test. `tripwire journeys [runId] [--all]` replays them by code with no model and
  says still works, broke, bug still there or bug no longer shows. Passwords stay out of the files.
- The dashboard's Saved tests page shows saved journeys as Instant checks, with a Replay button,
  the last result and the step that failed.
- Locator-only repair: a replay that cannot find an element tries other ways recorded when the
  journey was saved, and `--repair` saves the one that worked. Expectations are never changed.
- `secondEngine: false` in the config turns the Selenium re-checks off.

### Changed

**A new look for the dashboard**
- Neutral charcoal dark theme with a vivid colour set, a matching light theme, and one round
  typeface (Outfit) everywhere. Buttons, tabs and the navigation are pills.
- The sidebar is now a top bar, with a four-step strip under it that shows where you are:
  pick a project, set up the run, watch the team, read the proof.
- Live run is the office floor, one line on what is happening and the findings board. Agent
  cards (a wave in the agent's colour rises as it works) and the coverage and cost tabs open
  from one button.
- The top bar has three places (Projects, Runs, Settings); pull requests, saved tests and
  playbooks are under More. Project cards show a name, an address and the last result.
- Settings, Run defaults: default browsers and a default challenge round for new runs.
- New run is three things: a project, Quick check or Full test, and Start. Browsers, models,
  budget and the rest are behind Change and default to your Settings.
- Status, verdict and severity badges are soft filled chips with an icon each.
- A getting started guide on the Projects page ticks itself off as you add a project, connect
  a model, start a run and open a report.

### Security

- Four indirect dependencies moved to their fixed releases through pnpm overrides: `effect`
  (under Prisma's config), `@electron/asar`, `minimatch` (under frida) and `zod` (under
  rea-agents). REA stays on 6.8.0, because 6.9.0 needs a newer Node than the 22.18 Tripwire
  supports.

### Removed

- The UI kit page.

## [0.2.0] - 2026-11-22

Four ways to trust a run more: bugs have to survive an attack, testers get different angles,
simulated users show where people stop, and fix proposals compete.

### Added

**Bug challenge round**
- Before a Critical or High bug counts as confirmed, a Skeptic attacks it (FATAL, MAJOR or MINOR),
  a Defender concedes or rebuts with fresh evidence, and the Reviewer re-runs it and scores it.
- Code decides the outcome from a weighted rubric with a pass mark of 60 of 100. No fresh
  reproduction, or a FATAL attack left standing, means not confirmed, whatever the score.
- A policy for which bugs go through it: `challenge` in the config and `tripwire run --challenge`,
  with `serious` (the default), `all` or `off`.
- Claude Code mode: `tripwire board challenge`, `attack`, `defend` and `judge`, and a
  `tripwire-skeptic` sub-agent.
- The exchange is saved to `challenges.jsonl` and shown in bug files and the report.

**Tester cards**
- Several testers share one scope, and each is dealt a persona, a tour and a technique from
  `playbooks/cards.json`: 8 personas, 6 tours and 8 techniques, 384 cards.
- Deals are seeded, never repeat a card and spread every list evenly.
- A persona changes the real browser: screen size, touch, locale, reduced motion, colour scheme
  and network speed. A keyboard-only persona is refused `browser.click`.
- The Lead deals with `agent.spawnCrowd` in App mode. Claude Code mode uses `tripwire cards deal`,
  and `tripwire cards list` shows the catalogue.
- A Tester cards table in the report: which personas, tours and techniques found what.

**User crowd**
- `tripwire crowd`: 2 to 50 simulated users, each a different persona, try one goal. Code counts
  who reached it, who gave up, who got stuck and where.
- Goals with milestones in the config (`crowd.goals`), checked against the page address or its text.
  A user that says done while the last milestone never showed is not counted as reached.
- A funnel, a by-persona table and stuck points with screenshots. A place where 3 or more users
  stopped goes to the findings board as `needs_review`.
- Base against head: `--base-url` and `tripwire crowd compare`, with a warning for small crowds.
- Claude Code mode: the `tripwire-crowd` skill, a `tripwire-crowd-user` sub-agent, and
  `tripwire crowd new`, `record` and `finish`.

**Fix Guide arena**
- Opt-in with `fixArena` in the config or `tripwire run --fix-arena`, for up to 3 Critical bugs:
  three fix proposals with different approaches attack each other, a judge scores them and code
  picks the winner. A proposal with a verified flaw never wins.
- A `repo` config field, so the arena can read the product's code.

**Also**
- A cost estimate printed before a crowd, a card deal or an arena spends anything. A crowd refuses
  a model with no known price unless you pass `--allow-unpriced`.
- `tripwire accounts`, and `tripwire accounts --for-agents` for sub-agents in Claude Code mode.
- Two playbooks, `skeptic.md` and `crowd-user.md`, covered by `pnpm check:playbooks`.
- Dashboard: a User crowd run type and a Challenge round select on New run, a Challenge round
  panel on the bug page, a Crowd tab on the run page, and the Skeptic and crowd users on the QA Floor.
- Docs: `docs/challenge.md`, `docs/tester-cards.md`, `docs/crowd.md` and `docs/fix-guide-arena.md`.

### Changed

- With the challenge round on, which is the default, a Critical or High bug that never got its
  challenge is not confirmed. The run then comes out Incomplete, or Not ready when a Critical bug
  is already confirmed. `tripwire run finish` applies the same rule in Claude Code mode.
- A bug that does not survive its challenge moves to `needs_review`.
- The Lead no longer sends every High and Critical bug to a Reviewer. Tripwire runs the challenge
  round itself after the Lead finishes. Set `challenge: "off"` to keep the single review.
- The Lead still stops spawning at 85% of the budget. The challenge round's own agents run until
  the budget is spent.
- Pull request runs are unchanged: they keep their base-branch check and skip the challenge round.
- A project without its own `playbooks/` folder now uses the playbooks and cards that ship with
  Tripwire. A project's own files still win.
- Claude Code sub-agents get test accounts from `tripwire accounts --for-agents` instead of reading
  `tripwire.config.ts`.

### Fixed

- App mode in a project made with `tripwire init` no longer stops with "playbook not found".
- Claude Code sub-agents can use test accounts whose passwords live in `.env`, which they are not
  allowed to read.

## [0.1.0] - 2026-11-22

First public release.

### Added

**Run modes**
- Claude Code mode: the session is the Lead, sub-agents come from `.claude/agents/`, no API keys.
- App mode: the engine in `packages/core` runs the team with your own API keys or local models.

**Agents and playbooks**
- A Lead agent that plans, spawns sub-agents, fills gaps and compiles the result.
- 17 agent playbooks (the Lead and 16 sub-agents) plus shared rules, a tool reference and the bug
  report format. `pnpm check:playbooks` enforces the structure.
- Custom agent types the Lead can define during a run, saved to `playbooks/custom/`.

**Model providers**
- Five providers: Anthropic, Google, xAI, OpenAI and Ollama, with a strong and a cheap tier.
- A fallback model, cached system prompts where supported, and cost tracking per agent and per run.
- A budget cap: spawning stops at 85% of the budget and every agent stops at 100%.

**Tool layer and safety**
- Browser tools on Playwright with video and trace, axe-core scans, Lighthouse audits, HTTP
  requests, a crawler, layout checks and network profiles.
- Safety enforced in code: target allowlist, environment flag with production restrictions,
  test-account vault with redaction, rate limit and kill switch.
- REA for recon through its MCP server, for the Recon agent only.

**Quality controls**
- Findings board with an evidence gate, a Reviewer pass and dedupe by finding hash.

**Dashboard**
- Local dashboard on 127.0.0.1: projects, runs, pull requests, regression library, playbooks and
  settings, with saved secrets encrypted.
- The QA Floor live view of a run, with replay.

**Reports**
- HTML and PDF reports with a verdict: Ready, Ready with risks or Not ready.
- Bug files, bug clips cut from session video, and a developer handoff pack (`tripwire pack`).

**Pull requests**
- `tripwire pr` with a Change Impact agent, a PASS, WARN or FAIL verdict, a PR comment and a check run.
- A GitHub Action (`action.yml`) and an example workflow.

**Tickets**
- Jira push with one issue per confirmed bug, evidence attached, and no duplicates on a second push.
- The same push to any tracker through MCP, and run summaries to chat through MCP.

**CLI**
- `tripwire` with `init`, `doctor`, `run`, `pr`, `runs`, `report`, `pack`, `jira`, `tickets`, `mcp`,
  `notify`, `providers`, `browsers` and the standalone tools. See `docs/cli.md`.

[0.3.0]: https://github.com/AR-101/tripwire-qa/releases/tag/v0.3.0
[0.2.0]: https://github.com/AR-101/tripwire-qa/releases/tag/v0.2.0
[0.1.0]: https://github.com/AR-101/tripwire-qa/releases/tag/v0.1.0
